import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import type { Pool as PgPool, PoolClient as PgClient } from 'pg';
import type {
  AlertLogRecord,
  AlertSeverity,
  AlertStatus,
  AoiLinkStatus,
  AssetFootprintRecord,
  AssetLinkRecord,
  AssetObservation,
  AssetRiskScore,
  ConnectorStatusItem,
  DataSourceMode,
  DataSourceRecord,
  DataSourceStatus,
  EoSceneRecord,
  Era5BaselinePoint,
  FireHotspotRecord,
  FireHotspotUpsertResult,
  GeoJsonPolygonGeometry,
  IngestRunRecord,
  Model3DAccuracyClass,
  Model3DFormat,
  Model3DRecord,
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
import { getEarthEngineConfigSummary } from './googleEarthEngine.ts';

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

export type Model3DPatch = Partial<
  Pick<
    Model3DRecord,
    | 'name'
    | 'assetId'
    | 'lon'
    | 'lat'
    | 'heightOffsetM'
    | 'headingDeg'
    | 'pitchDeg'
    | 'rollDeg'
    | 'scale'
    | 'accuracyClass'
    | 'sourceNote'
  >
>;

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
  listDataSources(): Promise<DataSourceRecord[]>;
  updateDataSourceState(
    key: string,
    patch: Partial<
      Pick<DataSourceRecord, 'status' | 'mode' | 'lastSyncAt' | 'lastError' | 'recordCount' | 'latencyMs'>
    >
  ): Promise<DataSourceRecord | null>;
  upsertAssetLinks(rows: AssetLinkRecord[]): Promise<number>;
  listAssetLinks(): Promise<AssetLinkRecord[]>;
  getAssetLink(assetId: string): Promise<AssetLinkRecord | null>;
  updateAssetLatestScenes(
    assetId: string,
    patch: { latestS2SceneId?: string | null; latestWofsSceneId?: string | null }
  ): Promise<void>;
  upsertAssetFootprint(row: AssetFootprintRecord): Promise<void>;
  listAssetFootprints(): Promise<AssetFootprintRecord[]>;
  getAssetFootprint(assetId: string): Promise<AssetFootprintRecord | null>;
  upsertEoScenes(rows: EoSceneRecord[]): Promise<number>;
  listEoScenes(aoiId?: string): Promise<EoSceneRecord[]>;
  replaceFireHotspots(rows: FireHotspotRecord[]): Promise<number>;
  upsertFireHotspots(rows: FireHotspotRecord[]): Promise<FireHotspotUpsertResult>;
  listFireHotspots(limit?: number): Promise<FireHotspotRecord[]>;
  insertModel3D(record: Model3DRecord): Promise<Model3DRecord>;
  listModels3D(): Promise<Model3DRecord[]>;
  getModel3D(id: string): Promise<Model3DRecord | null>;
  updateModel3D(id: string, patch: Model3DPatch): Promise<Model3DRecord | null>;
  deleteModel3D(id: string): Promise<Model3DRecord | null>;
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

const ALL_ASSET_IDS = [
  'ENG-001',
  'WAT-002',
  'URB-003',
  'WAT-004',
  'URB-005',
  'MIN-006',
  'MIN-007',
  'ECO-008',
  'ECO-009',
  'TRN-010',
];

const HYDRO_ASSET_IDS = ['WAT-002', 'WAT-004', 'ECO-008', 'ECO-009', 'TRN-010'];

export const SEEDED_DATA_SOURCES: Array<
  Omit<DataSourceRecord, 'status' | 'lastSyncAt' | 'lastError' | 'recordCount' | 'latencyMs'> & {
    defaultStatus: DataSourceStatus;
    defaultRecordCount: number;
  }
> = [
  {
    key: 'open-meteo-forecast',
    name: 'Open-Meteo Weather Forecast',
    category: 'Weather & ET₀',
    mode: 'scheduled',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://api.open-meteo.com/v1/forecast',
    licence: 'CC BY 4.0 (Free tier non-commercial)',
    attribution: 'Open-Meteo Weather & Forecast API',
    feedsLayers: ['Weather stations', 'H3 Drought Grid'],
    feedsAssets: ALL_ASSET_IDS,
    detail: '14-day observed history + 8-day forecast (precip, tmax, tmin, ET₀, wind, soil moisture).',
  },
  {
    key: 'open-meteo-flood',
    name: 'Open-Meteo GloFAS Flood API',
    category: 'River Discharge',
    mode: 'scheduled',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://flood-api.open-meteo.com/v1/flood',
    licence: 'CC BY 4.0 (Copernicus EFAS/GloFAS)',
    attribution: 'Copernicus Emergency Management Service / Open-Meteo',
    feedsLayers: ['Catchments Flood Risk'],
    feedsAssets: HYDRO_ASSET_IDS,
    detail: 'Daily modelled river discharge (m³/s) for catchments, ADM1 districts, and hydro assets.',
  },
  {
    key: 'open-meteo-era5',
    name: 'Open-Meteo Archive / ERA5 Baseline',
    category: 'Climatology Baseline',
    mode: 'scheduled',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://archive-api.open-meteo.com/v1/archive',
    licence: 'Copernicus C3S / ECMWF Licence',
    attribution: 'ECMWF ERA5 Reanalysis (1995–2024) via Open-Meteo Archive',
    feedsLayers: ['ERA5 Heat Anomaly'],
    feedsAssets: ALL_ASSET_IDS,
    detail: '30-year day-of-year Tmax & 30-day precip climatology cached across Botswana zones.',
  },
  {
    key: 'open-meteo-ensemble',
    name: 'Open-Meteo 40-Member Ensemble',
    category: 'Ensemble Forecast',
    mode: 'scheduled',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://ensemble-api.open-meteo.com/v1/ensemble',
    licence: 'CC BY 4.0 (Free tier non-commercial)',
    attribution: 'ECMWF IFS025 Ensemble via Open-Meteo',
    feedsLayers: [],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'P10 / P50 / P90 rainfall and Tmax spread per asset.',
  },
  {
    key: 'polygon-risk',
    name: 'Spatial Polygon Risk Grid',
    category: 'Spatial Analytics',
    mode: 'scheduled',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://api.open-meteo.com/v1/forecast',
    licence: 'CC BY 4.0 / Internal Calibration',
    attribution: 'GCDTP Water-Balance & Heat Anomaly Engine',
    feedsLayers: ['H3 Drought Grid', 'ERA5 Heat Anomaly', 'Catchments Flood Risk', 'ADM1 Districts'],
    feedsAssets: ALL_ASSET_IDS,
    detail: '322 H3 res-4 hexagons, 150 HydroBASINS L7 catchments, and 10 ADM1 districts.',
  },
  {
    key: 'pc-sentinel2',
    name: 'Planetary Computer Sentinel-2 L2A',
    category: 'Earth Observation',
    mode: 'scheduled',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
    licence: 'Copernicus Sentinel Data (Free & Open)',
    attribution: 'Microsoft Planetary Computer / ESA Copernicus Sentinel-2',
    feedsLayers: ['Sentinel-2 L2A'],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'Sentinel-2 L2A true color & NDVI imagery + STAC scene metadata across portfolio assets.',
  },
  {
    key: 'dea-wofs',
    name: 'Digital Earth Africa WOfS',
    category: 'Surface Water',
    mode: 'scheduled',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://explorer.digitalearth.africa/stac/search',
    licence: 'CC BY 4.0',
    attribution: 'Digital Earth Africa Water Observations from Space (wofs_ls)',
    feedsLayers: ['Observed surface water'],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'Historical surface water pass tiles & STAC scene catalog across portfolio assets (not flood extent).',
  },
  {
    key: 'dea-waterbodies',
    name: 'DE Africa Waterbodies WFS',
    category: 'Reference Waterbody',
    mode: 'on-demand',
    defaultStatus: 'live',
    defaultRecordCount: 1,
    url: 'https://geoserver.digitalearth.africa/geoserver/wfs',
    licence: 'CC BY 4.0',
    attribution: 'Digital Earth Africa Waterbodies (ked7m5wwuf)',
    feedsLayers: ['Dam historical extent'],
    feedsAssets: ['WAT-002'],
    detail: 'Verified historical water extent outline for Gaborone Dam (1,161 vertices).',
  },
  {
    key: 'chirps-prelim',
    name: 'UCSB CHIRPS v3.0 Prelim',
    category: 'Satellite Rainfall',
    mode: 'on-demand',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://data.chc.ucsb.edu/products/CHIRPS/v3.0/daily/final/COG/',
    licence: 'CC BY 4.0',
    attribution: 'UCSB Climate Hazards Center CHIRPS v3.0 Prelim',
    feedsLayers: ['CHIRPS rainfall'],
    feedsAssets: ['WAT-002', 'WAT-004'],
    detail: '0.05-degree satellite rainfall GeoTIFF clipped to Notwane upstream catchment.',
  },
  {
    key: 'osm-overpass',
    name: 'OpenStreetMap Overpass',
    category: 'Infrastructure & Footprints',
    mode: 'on-demand',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://overpass.openstreetmap.fr/api/interpreter',
    licence: 'ODbL 1.0 (© OpenStreetMap contributors)',
    attribution: 'OpenStreetMap contributors via Overpass API',
    feedsLayers: ['Local OSM context', 'Asset Footprints'],
    feedsAssets: ['ENG-001', 'WAT-002', 'URB-003', 'MIN-006', 'MIN-007', 'TRN-010'],
    detail: 'Bounded local roads, buildings, facilities, and unofficial industrial/bridge footprints.',
  },
  {
    key: 'google-flood',
    name: 'Google Flood Forecasting API',
    category: 'Flood Gauges',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://floodforecasting.googleapis.com/v1/gauges:searchGaugesByArea',
    licence: 'Google Maps / Flood Hub Terms',
    attribution: 'Google Flood Forecasting API',
    feedsLayers: [],
    feedsAssets: ['WAT-002', 'WAT-004', 'ECO-009', 'TRN-010'],
    detail: 'Server-side regional flood gauge lookup when GOOGLE_FLOOD_API_KEY is configured.',
  },
  {
    key: 'nasa-firms',
    name: 'NASA Active Fire (FIRMS / EONET)',
    category: 'Thermal / Wildfire',
    mode: 'scheduled',
    defaultStatus: 'on-demand',
    defaultRecordCount: 0,
    url: 'https://firms.modaps.eosdis.nasa.gov/',
    licence: 'NASA Earthdata Open Data Policy',
    attribution: 'NASA FIRMS (VIIRS SNPP/NOAA-20/NOAA-21, MODIS NRT) / NASA EONET',
    feedsLayers: ['Active Fires'],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'Satellite thermal & active fire observations across Botswana (NASA FIRMS with FIRMS_MAP_KEY, else EONET Wildfires).',
  },
  {
    key: 'cesium-terrain',
    name: 'Cesium ion Terrain & Imagery',
    category: 'Terrain / Elevation',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://ion.cesium.com/',
    licence: 'Cesium ion Community / Commercial Terms',
    attribution: 'Cesium World Terrain / Bing Maps Aerial / WGS84 Ellipsoid',
    feedsLayers: ['World Terrain', 'Cesium ion Aerial'],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'Cesium World Terrain and ion imagery when VITE_CESIUM_ION_TOKEN is verified; otherwise WGS84 Ellipsoid.',
  },
  {
    key: 'geoboundaries',
    name: 'geoBoundaries Botswana ADM1 & ADM2',
    category: 'Administrative Boundaries',
    mode: 'manual',
    defaultStatus: 'live',
    defaultRecordCount: 35,
    url: 'https://www.geoboundaries.org/',
    licence: 'CC BY 4.0 (RCMRD / SERVIR)',
    attribution: 'geoBoundaries / RCMRD SERVIR Botswana',
    feedsLayers: ['ADM1 Districts'],
    feedsAssets: ALL_ASSET_IDS,
    detail: '10 ADM1 districts and 25 ADM2 sub-district boundary polygons.',
  },
  {
    key: 'hydrosheds',
    name: 'HydroSHEDS Basins & Rivers',
    category: 'Hydrology Polygons',
    mode: 'manual',
    defaultStatus: 'live',
    defaultRecordCount: 3150,
    url: 'https://www.hydrosheds.org/',
    licence: 'WWF HydroSHEDS Free Non-Commercial / CC BY 4.0',
    attribution: 'WWF HydroSHEDS HydroBASINS L7 & HydroRIVERS',
    feedsLayers: ['Catchments Flood Risk', 'HydroRIVERS', 'Notwane catchment'],
    feedsAssets: ALL_ASSET_IDS,
    detail: '150 HydroBASINS Level-7 catchments and 3,000 HydroRIVERS stream reaches.',
  },
  {
    key: 'models-3d',
    name: '3D Digital Twin Meshes & Splats',
    category: '3D Models (GLB / Splat)',
    mode: 'manual',
    defaultStatus: 'live',
    defaultRecordCount: 0,
    url: '/api/models',
    licence: 'User-Uploaded / Asset Owner Data',
    attribution: 'DigiTwin XR 3D Model Workspace',
    feedsLayers: ['3D Models'],
    feedsAssets: ALL_ASSET_IDS,
    detail: 'Georeferenced GLB/glTF engineering meshes and Gaussian splat scenes stored locally.',
  },
  {
    key: 'google-earth-engine',
    name: 'Google Earth Engine Service',
    category: 'Earth Engine Compute',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://earthengine.googleapis.com/',
    licence: 'Google Earth Engine Terms',
    attribution: 'Google Earth Engine',
    feedsLayers: ['Dynamic World Land Cover'],
    feedsAssets: ['WAT-002', 'URB-003', 'WAT-004'],
    detail:
      'Shared server-side Earth Engine runtime supporting service account JSON and Cloud Run metadata/ADC identity.',
  },
  {
    key: 'google-dynamic-world',
    name: 'Google Dynamic World v1',
    category: 'Land Cover (10 m)',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1',
    licence: 'CC BY 4.0',
    attribution: 'Google & World Resources Institute (GOOGLE/DYNAMICWORLD/V1)',
    feedsLayers: ['Dynamic World Land Cover'],
    feedsAssets: ['WAT-002', 'URB-003', 'WAT-004'],
    detail:
      'Stage-1 on-demand 10 m near-real-time 9-class land cover and pixel confidence analysis over verified AOIs.',
  },
  {
    key: 'google-alphaearth',
    name: 'AlphaEarth Foundations Embeddings',
    category: 'Foundation Embeddings (Stub)',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_SATELLITE_EMBEDDING_V1_ANNUAL',
    licence: 'CC BY 4.0',
    attribution: 'Google DeepMind / Google Earth Engine (GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL)',
    feedsLayers: [],
    feedsAssets: ['WAT-002', 'URB-003', 'WAT-004'],
    detail:
      'Catalog registration & access check only — AlphaEarth embedding processing is out of scope in Stage 1.',
  },
  {
    key: 'google-weathernext3',
    name: 'Google WeatherNext 3 Forecast',
    category: 'AI Weather Forecast (Stub)',
    mode: 'on-demand',
    defaultStatus: 'unavailable',
    defaultRecordCount: 0,
    url: 'https://developers.google.com/earth-engine/datasets/catalog',
    licence: 'Google WeatherNext Terms / Earth Engine Access Required',
    attribution: 'Google DeepMind / WeatherNext',
    feedsLayers: [],
    feedsAssets: ALL_ASSET_IDS,
    detail:
      'Catalog registration & access/status check only — WeatherNext 3 forecast ingestion is out of scope in Stage 1.',
  },
];

const SOURCE_DETAIL_MAP = new Map(SEEDED_DATA_SOURCES.map((s) => [s.key, s.detail]));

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
  lastIngest: IngestRunRecord | null,
  dataSources: DataSourceRecord[],
  assetLinks: AssetLinkRecord[],
  assetFootprints: AssetFootprintRecord[],
  fireHotspots: FireHotspotRecord[]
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

  const connectors: ConnectorStatusItem[] = dataSources.map((src) => ({
    id: src.key,
    key: src.key,
    name: src.name,
    category: src.category,
    mode: src.mode,
    status: src.status,
    lastSync: src.lastSyncAt,
    lastSyncAt: src.lastSyncAt,
    lastError: src.lastError,
    recordCount: src.recordCount,
    latencyMs: src.latencyMs,
    licence: src.licence,
    attribution: src.attribution,
    feedsLayers: src.feedsLayers,
    feedsAssets: src.feedsAssets,
    url: src.url,
    detail: src.lastError
      ? `${src.detail || src.attribution} (Error: ${src.lastError})`
      : src.detail || src.attribution,
  }));

  const sourceStates: Record<string, DataSourceStatus> = {};
  for (const src of dataSources) {
    sourceStates[src.key] = src.status;
  }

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
    assetLinks,
    assetFootprints,
    fireHotspots,
    meta: { sourceStates },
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

function parseJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapDataSourceRow(r: Record<string, unknown>): DataSourceRecord {
  const key = String(r.key);
  return {
    key,
    name: String(r.name),
    category: String(r.category),
    mode: String(r.mode) as DataSourceMode,
    status: String(r.status) as DataSourceStatus,
    url: String(r.url),
    licence: String(r.licence),
    attribution: String(r.attribution),
    lastSyncAt: r.lastSyncAt ? String(r.lastSyncAt) : null,
    lastError: r.lastError ? String(r.lastError) : null,
    recordCount: Number(r.recordCount ?? 0),
    latencyMs: r.latencyMs === null || r.latencyMs === undefined ? null : Number(r.latencyMs),
    feedsLayers: parseJsonArray(r.feedsLayers),
    feedsAssets: parseJsonArray(r.feedsAssets),
    detail: SOURCE_DETAIL_MAP.get(key) || String(r.attribution),
  };
}

function mapAssetLinkRow(r: Record<string, unknown>): AssetLinkRecord {
  return {
    assetId: String(r.assetId),
    h3Res4: r.h3Res4 ? String(r.h3Res4) : null,
    h3Res5: r.h3Res5 ? String(r.h3Res5) : null,
    catchmentId: r.catchmentId ? String(r.catchmentId) : null,
    adm1Id: r.adm1Id ? String(r.adm1Id) : null,
    adm2Id: r.adm2Id ? String(r.adm2Id) : null,
    aoiId: r.aoiId ? String(r.aoiId) : null,
    aoiStatus: String(r.aoiStatus) as AoiLinkStatus,
    neededBoundarySource: r.neededBoundarySource ? String(r.neededBoundarySource) : null,
    openMeteoLat: Number(r.openMeteoLat),
    openMeteoLon: Number(r.openMeteoLon),
    glofasLat: r.glofasLat === null || r.glofasLat === undefined ? null : Number(r.glofasLat),
    glofasLon: r.glofasLon === null || r.glofasLon === undefined ? null : Number(r.glofasLon),
    era5Zone: r.era5Zone ? String(r.era5Zone) : null,
    latestS2SceneId: r.latestS2SceneId ? String(r.latestS2SceneId) : null,
    latestWofsSceneId: r.latestWofsSceneId ? String(r.latestWofsSceneId) : null,
    updatedAt: String(r.updatedAt),
  };
}

function mapAssetFootprintRow(r: Record<string, unknown>): AssetFootprintRecord {
  const geom =
    typeof r.geometry === 'string'
      ? (JSON.parse(r.geometry) as GeoJsonPolygonGeometry)
      : (r.geometry as GeoJsonPolygonGeometry);
  return {
    assetId: String(r.assetId),
    source: String(r.source),
    osmId: String(r.osmId),
    geometry: geom,
    fetchedAt: String(r.fetchedAt),
  };
}

function mapEoSceneRow(r: Record<string, unknown>): EoSceneRecord {
  let bbox: [number, number, number, number] = [20, -27, 29, -18];
  if (typeof r.bbox === 'string' && r.bbox.trim()) {
    try {
      const parsed = JSON.parse(r.bbox) as number[];
      if (Array.isArray(parsed) && parsed.length >= 4) {
        bbox = [Number(parsed[0]), Number(parsed[1]), Number(parsed[2]), Number(parsed[3])];
      }
    } catch {
      // keep default bbox
    }
  } else if (Array.isArray(r.bbox) && r.bbox.length >= 4) {
    bbox = [Number(r.bbox[0]), Number(r.bbox[1]), Number(r.bbox[2]), Number(r.bbox[3])];
  }
  return {
    id: String(r.id),
    aoiId: String(r.aoiId),
    provider: String(r.provider) as EoSceneRecord['provider'],
    datetime: String(r.datetime),
    cloudCover: r.cloudCover === null || r.cloudCover === undefined ? null : Number(r.cloudCover),
    bbox,
    fetchedAt: String(r.fetchedAt),
  };
}

function mapFireHotspotRow(r: Record<string, unknown>): FireHotspotRecord {
  const numOrNull = (v: unknown) =>
    v === null || v === undefined || v === '' ? null : Number(v);
  const strOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
  const dn = strOrNull(r.daynight);
  return {
    id: String(r.id),
    provider: String(r.provider) as FireHotspotRecord['provider'],
    title: String(r.title),
    lat: Number(r.lat),
    lon: Number(r.lon),
    detectedAt: String(r.detectedAt),
    confidence: strOrNull(r.confidence),
    frp: numOrNull(r.frp),
    fetchedAt: String(r.fetchedAt),
    source: strOrNull(r.source),
    satellite: strOrNull(r.satellite),
    instrument: strOrNull(r.instrument),
    brightness: numOrNull(r.brightness),
    brightness2: numOrNull(r.brightness2),
    scan: numOrNull(r.scan),
    track: numOrNull(r.track),
    acqDate: strOrNull(r.acqDate),
    acqTime: strOrNull(r.acqTime),
    version: strOrNull(r.version),
    daynight: dn === 'D' || dn === 'N' ? dn : null,
    attribution: strOrNull(r.attribution),
    areaTag: strOrNull(r.areaTag),
  };
}

function mapModel3DRow(r: Record<string, unknown>): Model3DRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    assetId: r.assetId ? String(r.assetId) : null,
    format: String(r.format) as Model3DFormat,
    filePath: String(r.filePath),
    fileSizeBytes: Number(r.fileSizeBytes ?? 0),
    lon: Number(r.lon),
    lat: Number(r.lat),
    heightOffsetM: Number(r.heightOffsetM ?? 0),
    headingDeg: Number(r.headingDeg ?? 0),
    pitchDeg: Number(r.pitchDeg ?? 0),
    rollDeg: Number(r.rollDeg ?? 0),
    scale: Number(r.scale ?? 1),
    accuracyClass: String(r.accuracyClass) as Model3DAccuracyClass,
    sourceNote: String(r.sourceNote || ''),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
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

    CREATE TABLE IF NOT EXISTS data_sources (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      url TEXT NOT NULL,
      licence TEXT NOT NULL,
      attribution TEXT NOT NULL,
      lastSyncAt TEXT,
      lastError TEXT,
      recordCount INTEGER NOT NULL DEFAULT 0,
      latencyMs INTEGER,
      feedsLayers TEXT NOT NULL DEFAULT '[]',
      feedsAssets TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS asset_links (
      assetId TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
      h3Res4 TEXT,
      h3Res5 TEXT,
      catchmentId TEXT,
      adm1Id TEXT,
      adm2Id TEXT,
      aoiId TEXT,
      aoiStatus TEXT NOT NULL,
      neededBoundarySource TEXT,
      openMeteoLat REAL NOT NULL,
      openMeteoLon REAL NOT NULL,
      glofasLat REAL,
      glofasLon REAL,
      era5Zone TEXT,
      latestS2SceneId TEXT,
      latestWofsSceneId TEXT,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS asset_footprints (
      assetId TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      osmId TEXT NOT NULL,
      geometry TEXT NOT NULL,
      fetchedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eo_scenes (
      id TEXT NOT NULL,
      aoiId TEXT NOT NULL,
      provider TEXT NOT NULL,
      datetime TEXT NOT NULL,
      cloudCover REAL,
      bbox TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      PRIMARY KEY (id, aoiId)
    );

    CREATE TABLE IF NOT EXISTS fire_hotspots (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      title TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      detectedAt TEXT NOT NULL,
      confidence TEXT,
      frp REAL,
      fetchedAt TEXT NOT NULL,
      source TEXT,
      satellite TEXT,
      instrument TEXT,
      brightness REAL,
      brightness2 REAL,
      scan REAL,
      track REAL,
      acqDate TEXT,
      acqTime TEXT,
      version TEXT,
      daynight TEXT,
      attribution TEXT,
      areaTag TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fire_hotspots_detected ON fire_hotspots(detectedAt DESC);

    CREATE TABLE IF NOT EXISTS models_3d (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      assetId TEXT,
      format TEXT NOT NULL,
      filePath TEXT NOT NULL,
      fileSizeBytes INTEGER NOT NULL DEFAULT 0,
      lon REAL NOT NULL,
      lat REAL NOT NULL,
      heightOffsetM REAL NOT NULL DEFAULT 0,
      headingDeg REAL NOT NULL DEFAULT 0,
      pitchDeg REAL NOT NULL DEFAULT 0,
      rollDeg REAL NOT NULL DEFAULT 0,
      scale REAL NOT NULL DEFAULT 1,
      accuracyClass TEXT NOT NULL DEFAULT 'approximate',
      sourceNote TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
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
  const fireCols = new Set(
    (db.prepare('PRAGMA table_info(fire_hotspots)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  const fireMigrations: Array<[string, string]> = [
    ['source', 'TEXT'],
    ['satellite', 'TEXT'],
    ['instrument', 'TEXT'],
    ['brightness', 'REAL'],
    ['brightness2', 'REAL'],
    ['scan', 'REAL'],
    ['track', 'REAL'],
    ['acqDate', 'TEXT'],
    ['acqTime', 'TEXT'],
    ['version', 'TEXT'],
    ['daynight', 'TEXT'],
    ['attribution', 'TEXT'],
    ['areaTag', 'TEXT'],
  ];
  for (const [col, colType] of fireMigrations) {
    if (!fireCols.has(col)) {
      db.exec(`ALTER TABLE fire_hotspots ADD COLUMN ${col} ${colType};`);
    }
  }

  seedInitialAssets(db);
  seedDataSourcesSqlite(db);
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

function seedDataSourcesSqlite(db: DatabaseSync): void {
  const hasIon = Boolean(process.env.VITE_CESIUM_ION_TOKEN?.trim());
  const hasFirms = Boolean(process.env.FIRMS_MAP_KEY?.trim());
  const hasGoogleFlood = Boolean(process.env.GOOGLE_FLOOD_API_KEY?.trim());
  const geeSummary = getEarthEngineConfigSummary();
  const hasGeeConfig = geeSummary.configured;
  const nowIso = new Date().toISOString();

  // Never overwrite runtime status, lastSyncAt, lastError, recordCount, latencyMs on existing rows,
  // except migrating legacy 'planned' statuses and reflecting env-configured terrain/flood/FIRMS/GEE keys.
  const stmt = db.prepare(`
    INSERT INTO data_sources (
      key, name, category, mode, status, url, licence, attribution,
      lastSyncAt, lastError, recordCount, latencyMs, feedsLayers, feedsAssets
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      mode = excluded.mode,
      status = CASE
        WHEN data_sources.status = 'planned' THEN excluded.status
        WHEN data_sources.key = 'cesium-terrain' AND excluded.status = 'unavailable' THEN 'unavailable'
        WHEN data_sources.key = 'cesium-terrain' AND excluded.status = 'configured' AND data_sources.status = 'unavailable' THEN 'configured'
        WHEN data_sources.key = 'nasa-firms' AND excluded.status = 'configured' AND data_sources.status IN ('on-demand', 'unavailable') THEN 'configured'
        WHEN data_sources.key = 'google-flood' AND excluded.status = 'unavailable' AND data_sources.status != 'live' THEN excluded.status
        WHEN data_sources.key IN ('google-earth-engine', 'google-dynamic-world', 'google-alphaearth', 'google-weathernext3')
          AND excluded.status = 'unavailable' AND data_sources.status IN ('configured', 'authenticated', 'error') THEN 'unavailable'
        WHEN data_sources.key IN ('google-earth-engine', 'google-dynamic-world', 'google-alphaearth', 'google-weathernext3')
          AND excluded.status = 'configured' AND data_sources.status = 'unavailable' THEN 'configured'
        ELSE data_sources.status
      END,
      url = excluded.url,
      licence = excluded.licence,
      attribution = excluded.attribution,
      feedsLayers = excluded.feedsLayers,
      feedsAssets = excluded.feedsAssets
  `);

  for (const s of SEEDED_DATA_SOURCES) {
    const isGeeKey =
      s.key === 'google-earth-engine' ||
      s.key === 'google-dynamic-world' ||
      s.key === 'google-alphaearth' ||
      s.key === 'google-weathernext3';
    const initialStatus: DataSourceStatus =
      s.key === 'cesium-terrain'
        ? hasIon
          ? 'configured'
          : 'unavailable'
        : s.key === 'nasa-firms' && hasFirms
        ? 'configured'
        : s.key === 'google-flood' && hasGoogleFlood
        ? 'on-demand'
        : isGeeKey
        ? hasGeeConfig
          ? 'configured'
          : 'unavailable'
        : s.defaultStatus;
    const initialLastSync = s.defaultStatus === 'live' ? nowIso : null;

    stmt.run(
      s.key,
      s.name,
      s.category,
      s.mode,
      initialStatus,
      s.url,
      s.licence,
      s.attribution,
      initialLastSync,
      isGeeKey && !hasGeeConfig ? geeSummary.reason : null,
      s.defaultRecordCount,
      null,
      JSON.stringify(s.feedsLayers),
      JSON.stringify(s.feedsAssets)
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

export function listDataSources(): DataSourceRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM data_sources ORDER BY key ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map(mapDataSourceRow);
}

export function updateDataSourceState(
  key: string,
  patch: Partial<
    Pick<DataSourceRecord, 'status' | 'mode' | 'lastSyncAt' | 'lastError' | 'recordCount' | 'latencyMs'>
  >
): DataSourceRecord | null {
  const db = getDb();
  const curRow = db.prepare('SELECT * FROM data_sources WHERE key = ?').get(key) as
    | Record<string, unknown>
    | undefined;
  if (!curRow) return null;
  const cur = mapDataSourceRow(curRow);

  const nextStatus = patch.status ?? cur.status;
  const nextMode = patch.mode ?? cur.mode;
  const nextLastSync = patch.lastSyncAt !== undefined ? patch.lastSyncAt : cur.lastSyncAt;
  const nextLastError = patch.lastError !== undefined ? patch.lastError : cur.lastError;
  const nextRecordCount = patch.recordCount !== undefined ? patch.recordCount : cur.recordCount;
  const nextLatencyMs = patch.latencyMs !== undefined ? patch.latencyMs : cur.latencyMs;

  db.prepare(
    `UPDATE data_sources
     SET status = ?, mode = ?, lastSyncAt = ?, lastError = ?, recordCount = ?, latencyMs = ?
     WHERE key = ?`
  ).run(nextStatus, nextMode, nextLastSync, nextLastError, nextRecordCount, nextLatencyMs, key);

  const updated = db.prepare('SELECT * FROM data_sources WHERE key = ?').get(key) as
    | Record<string, unknown>
    | undefined;
  return updated ? mapDataSourceRow(updated) : null;
}

export function upsertAssetLinks(rows: AssetLinkRecord[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO asset_links (
      assetId, h3Res4, h3Res5, catchmentId, adm1Id, adm2Id, aoiId, aoiStatus,
      neededBoundarySource, openMeteoLat, openMeteoLon, glofasLat, glofasLon,
      era5Zone, latestS2SceneId, latestWofsSceneId, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(assetId) DO UPDATE SET
      h3Res4 = excluded.h3Res4,
      h3Res5 = excluded.h3Res5,
      catchmentId = excluded.catchmentId,
      adm1Id = excluded.adm1Id,
      adm2Id = excluded.adm2Id,
      aoiId = excluded.aoiId,
      aoiStatus = excluded.aoiStatus,
      neededBoundarySource = excluded.neededBoundarySource,
      openMeteoLat = excluded.openMeteoLat,
      openMeteoLon = excluded.openMeteoLon,
      glofasLat = excluded.glofasLat,
      glofasLon = excluded.glofasLon,
      era5Zone = excluded.era5Zone,
      latestS2SceneId = COALESCE(excluded.latestS2SceneId, asset_links.latestS2SceneId),
      latestWofsSceneId = COALESCE(excluded.latestWofsSceneId, asset_links.latestWofsSceneId),
      updatedAt = excluded.updatedAt
  `);
  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.assetId,
        r.h3Res4,
        r.h3Res5,
        r.catchmentId,
        r.adm1Id,
        r.adm2Id,
        r.aoiId,
        r.aoiStatus,
        r.neededBoundarySource,
        r.openMeteoLat,
        r.openMeteoLon,
        r.glofasLat,
        r.glofasLon,
        r.era5Zone,
        r.latestS2SceneId,
        r.latestWofsSceneId,
        r.updatedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function listAssetLinks(): AssetLinkRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM asset_links ORDER BY assetId ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map(mapAssetLinkRow);
}

export function getAssetLink(assetId: string): AssetLinkRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM asset_links WHERE assetId = ?').get(assetId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapAssetLinkRow(row) : null;
}

export function updateAssetLatestScenes(
  assetId: string,
  patch: { latestS2SceneId?: string | null; latestWofsSceneId?: string | null }
): void {
  const db = getDb();
  const nowIso = new Date().toISOString();
  if (patch.latestS2SceneId !== undefined) {
    db.prepare('UPDATE asset_links SET latestS2SceneId = ?, updatedAt = ? WHERE assetId = ?').run(
      patch.latestS2SceneId,
      nowIso,
      assetId
    );
  }
  if (patch.latestWofsSceneId !== undefined) {
    db.prepare('UPDATE asset_links SET latestWofsSceneId = ?, updatedAt = ? WHERE assetId = ?').run(
      patch.latestWofsSceneId,
      nowIso,
      assetId
    );
  }
}

export function upsertAssetFootprint(row: AssetFootprintRecord): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO asset_footprints (assetId, source, osmId, geometry, fetchedAt)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(assetId) DO UPDATE SET
      source = excluded.source,
      osmId = excluded.osmId,
      geometry = excluded.geometry,
      fetchedAt = excluded.fetchedAt
  `).run(row.assetId, row.source, row.osmId, JSON.stringify(row.geometry), row.fetchedAt);
}

export function listAssetFootprints(): AssetFootprintRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM asset_footprints ORDER BY assetId ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map(mapAssetFootprintRow);
}

export function getAssetFootprint(assetId: string): AssetFootprintRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM asset_footprints WHERE assetId = ?').get(assetId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapAssetFootprintRow(row) : null;
}

export function upsertEoScenes(rows: EoSceneRecord[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO eo_scenes (id, aoiId, provider, datetime, cloudCover, bbox, fetchedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id, aoiId) DO UPDATE SET
      provider = excluded.provider,
      datetime = excluded.datetime,
      cloudCover = excluded.cloudCover,
      bbox = excluded.bbox,
      fetchedAt = excluded.fetchedAt
  `);
  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.id,
        r.aoiId,
        r.provider,
        r.datetime,
        r.cloudCover,
        JSON.stringify(r.bbox),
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

export function listEoScenes(aoiId?: string): EoSceneRecord[] {
  const db = getDb();
  const rows = (
    aoiId
      ? db.prepare('SELECT * FROM eo_scenes WHERE aoiId = ? ORDER BY datetime DESC').all(aoiId)
      : db.prepare('SELECT * FROM eo_scenes ORDER BY datetime DESC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map(mapEoSceneRow);
}

const FIRE_UPSERT_SQL_SQLITE = `
  INSERT INTO fire_hotspots (
    id, provider, title, lat, lon, detectedAt, confidence, frp, fetchedAt,
    source, satellite, instrument, brightness, brightness2, scan, track,
    acqDate, acqTime, version, daynight, attribution, areaTag
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    provider = excluded.provider,
    title = excluded.title,
    lat = excluded.lat,
    lon = excluded.lon,
    detectedAt = excluded.detectedAt,
    confidence = excluded.confidence,
    frp = excluded.frp,
    fetchedAt = excluded.fetchedAt,
    source = excluded.source,
    satellite = excluded.satellite,
    instrument = excluded.instrument,
    brightness = excluded.brightness,
    brightness2 = excluded.brightness2,
    scan = excluded.scan,
    track = excluded.track,
    acqDate = excluded.acqDate,
    acqTime = excluded.acqTime,
    version = excluded.version,
    daynight = excluded.daynight,
    attribution = excluded.attribution,
    areaTag = excluded.areaTag
`;

function fireHotspotParams(r: FireHotspotRecord) {
  return [
    r.id,
    r.provider,
    r.title,
    r.lat,
    r.lon,
    r.detectedAt,
    r.confidence ?? null,
    r.frp ?? null,
    r.fetchedAt,
    r.source ?? null,
    r.satellite ?? null,
    r.instrument ?? null,
    r.brightness ?? null,
    r.brightness2 ?? null,
    r.scan ?? null,
    r.track ?? null,
    r.acqDate ?? null,
    r.acqTime ?? null,
    r.version ?? null,
    r.daynight ?? null,
    r.attribution ?? null,
    r.areaTag ?? null,
  ] as const;
}

export function replaceFireHotspots(rows: FireHotspotRecord[]): number {
  const db = getDb();
  const stmt = db.prepare(FIRE_UPSERT_SQL_SQLITE);
  db.exec('BEGIN;');
  try {
    db.exec('DELETE FROM fire_hotspots;');
    for (const r of rows) {
      stmt.run(...fireHotspotParams(r));
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function upsertFireHotspots(rows: FireHotspotRecord[]): FireHotspotUpsertResult {
  const db = getDb();
  let inserted = 0;
  let updated = 0;
  if (rows.length > 0) {
    const existsStmt = db.prepare('SELECT 1 FROM fire_hotspots WHERE id = ?');
    const upsertStmt = db.prepare(FIRE_UPSERT_SQL_SQLITE);
    db.exec('BEGIN;');
    try {
      for (const r of rows) {
        const existed = existsStmt.get(r.id);
        upsertStmt.run(...fireHotspotParams(r));
        if (existed) updated++;
        else inserted++;
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
  const cntRow = db.prepare('SELECT COUNT(*) as cnt FROM fire_hotspots').get() as { cnt: number };
  return { inserted, updated, total: Number(cntRow?.cnt ?? 0) };
}

export function listFireHotspots(limit?: number): FireHotspotRecord[] {
  const db = getDb();
  const safeLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.min(10000, Math.floor(limit))
      : null;
  const rows = (
    safeLimit
      ? db.prepare('SELECT * FROM fire_hotspots ORDER BY detectedAt DESC LIMIT ?').all(safeLimit)
      : db.prepare('SELECT * FROM fire_hotspots ORDER BY detectedAt DESC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map(mapFireHotspotRow);
}

function syncModels3DSourceCountSqlite(db: DatabaseSync): void {
  const cntRow = db.prepare('SELECT COUNT(*) as cnt FROM models_3d').get() as { cnt: number };
  const cnt = Number(cntRow?.cnt ?? 0);
  db.prepare(
    `UPDATE data_sources SET recordCount = ?, lastSyncAt = COALESCE(lastSyncAt, ?) WHERE key = 'models-3d'`
  ).run(cnt, new Date().toISOString());
}

export function insertModel3D(record: Model3DRecord): Model3DRecord {
  const db = getDb();
  db.prepare(
    `INSERT INTO models_3d (
      id, name, assetId, format, filePath, fileSizeBytes,
      lon, lat, heightOffsetM, headingDeg, pitchDeg, rollDeg, scale,
      accuracyClass, sourceNote, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.name,
    record.assetId,
    record.format,
    record.filePath,
    record.fileSizeBytes,
    record.lon,
    record.lat,
    record.heightOffsetM,
    record.headingDeg,
    record.pitchDeg,
    record.rollDeg,
    record.scale,
    record.accuracyClass,
    record.sourceNote,
    record.createdAt,
    record.updatedAt
  );
  syncModels3DSourceCountSqlite(db);
  return record;
}

export function listModels3D(): Model3DRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM models_3d ORDER BY createdAt DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapModel3DRow);
}

export function getModel3D(id: string): Model3DRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM models_3d WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapModel3DRow(row) : null;
}

export function updateModel3D(id: string, patch: Model3DPatch): Model3DRecord | null {
  const db = getDb();
  const current = getModel3D(id);
  if (!current) return null;
  const nowIso = new Date().toISOString();
  const next: Model3DRecord = {
    ...current,
    name: patch.name !== undefined ? patch.name : current.name,
    assetId: patch.assetId !== undefined ? patch.assetId : current.assetId,
    lon: patch.lon !== undefined ? patch.lon : current.lon,
    lat: patch.lat !== undefined ? patch.lat : current.lat,
    heightOffsetM: patch.heightOffsetM !== undefined ? patch.heightOffsetM : current.heightOffsetM,
    headingDeg: patch.headingDeg !== undefined ? patch.headingDeg : current.headingDeg,
    pitchDeg: patch.pitchDeg !== undefined ? patch.pitchDeg : current.pitchDeg,
    rollDeg: patch.rollDeg !== undefined ? patch.rollDeg : current.rollDeg,
    scale: patch.scale !== undefined ? patch.scale : current.scale,
    accuracyClass: patch.accuracyClass !== undefined ? patch.accuracyClass : current.accuracyClass,
    sourceNote: patch.sourceNote !== undefined ? patch.sourceNote : current.sourceNote,
    updatedAt: nowIso,
  };
  db.prepare(
    `UPDATE models_3d SET
      name = ?, assetId = ?, lon = ?, lat = ?, heightOffsetM = ?,
      headingDeg = ?, pitchDeg = ?, rollDeg = ?, scale = ?,
      accuracyClass = ?, sourceNote = ?, updatedAt = ?
     WHERE id = ?`
  ).run(
    next.name,
    next.assetId,
    next.lon,
    next.lat,
    next.heightOffsetM,
    next.headingDeg,
    next.pitchDeg,
    next.rollDeg,
    next.scale,
    next.accuracyClass,
    next.sourceNote,
    next.updatedAt,
    id
  );
  return getModel3D(id);
}

export function deleteModel3D(id: string): Model3DRecord | null {
  const db = getDb();
  const current = getModel3D(id);
  if (!current) return null;
  db.prepare('DELETE FROM models_3d WHERE id = ?').run(id);
  syncModels3DSourceCountSqlite(db);
  return current;
}

export function getOverviewPayload(): OverviewPayload {
  return buildOverviewFromParts(
    listAssets(),
    listObservations(),
    listRiskScores(),
    listAlerts(),
    getLastIngestRun(),
    listDataSources(),
    listAssetLinks(),
    listAssetFootprints(),
    listFireHotspots(2500)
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

  async listDataSources(): Promise<DataSourceRecord[]> {
    return listDataSources();
  }

  async updateDataSourceState(
    key: string,
    patch: Partial<
      Pick<DataSourceRecord, 'status' | 'mode' | 'lastSyncAt' | 'lastError' | 'recordCount' | 'latencyMs'>
    >
  ): Promise<DataSourceRecord | null> {
    return updateDataSourceState(key, patch);
  }

  async upsertAssetLinks(rows: AssetLinkRecord[]): Promise<number> {
    return upsertAssetLinks(rows);
  }

  async listAssetLinks(): Promise<AssetLinkRecord[]> {
    return listAssetLinks();
  }

  async getAssetLink(assetId: string): Promise<AssetLinkRecord | null> {
    return getAssetLink(assetId);
  }

  async updateAssetLatestScenes(
    assetId: string,
    patch: { latestS2SceneId?: string | null; latestWofsSceneId?: string | null }
  ): Promise<void> {
    updateAssetLatestScenes(assetId, patch);
  }

  async upsertAssetFootprint(row: AssetFootprintRecord): Promise<void> {
    upsertAssetFootprint(row);
  }

  async listAssetFootprints(): Promise<AssetFootprintRecord[]> {
    return listAssetFootprints();
  }

  async getAssetFootprint(assetId: string): Promise<AssetFootprintRecord | null> {
    return getAssetFootprint(assetId);
  }

  async upsertEoScenes(rows: EoSceneRecord[]): Promise<number> {
    return upsertEoScenes(rows);
  }

  async listEoScenes(aoiId?: string): Promise<EoSceneRecord[]> {
    return listEoScenes(aoiId);
  }

  async replaceFireHotspots(rows: FireHotspotRecord[]): Promise<number> {
    return replaceFireHotspots(rows);
  }

  async upsertFireHotspots(rows: FireHotspotRecord[]): Promise<FireHotspotUpsertResult> {
    return upsertFireHotspots(rows);
  }

  async listFireHotspots(limit?: number): Promise<FireHotspotRecord[]> {
    return listFireHotspots(limit);
  }

  async insertModel3D(record: Model3DRecord): Promise<Model3DRecord> {
    return insertModel3D(record);
  }

  async listModels3D(): Promise<Model3DRecord[]> {
    return listModels3D();
  }

  async getModel3D(id: string): Promise<Model3DRecord | null> {
    return getModel3D(id);
  }

  async updateModel3D(id: string, patch: Model3DPatch): Promise<Model3DRecord | null> {
    return updateModel3D(id, patch);
  }

  async deleteModel3D(id: string): Promise<Model3DRecord | null> {
    return deleteModel3D(id);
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

          CREATE TABLE IF NOT EXISTS data_sources (
            key TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            mode TEXT NOT NULL,
            status TEXT NOT NULL,
            url TEXT NOT NULL,
            licence TEXT NOT NULL,
            attribution TEXT NOT NULL,
            "lastSyncAt" TEXT,
            "lastError" TEXT,
            "recordCount" INTEGER NOT NULL DEFAULT 0,
            "latencyMs" INTEGER,
            "feedsLayers" TEXT NOT NULL DEFAULT '[]',
            "feedsAssets" TEXT NOT NULL DEFAULT '[]'
          );

          CREATE TABLE IF NOT EXISTS asset_links (
            "assetId" TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
            "h3Res4" TEXT,
            "h3Res5" TEXT,
            "catchmentId" TEXT,
            "adm1Id" TEXT,
            "adm2Id" TEXT,
            "aoiId" TEXT,
            "aoiStatus" TEXT NOT NULL,
            "neededBoundarySource" TEXT,
            "openMeteoLat" DOUBLE PRECISION NOT NULL,
            "openMeteoLon" DOUBLE PRECISION NOT NULL,
            "glofasLat" DOUBLE PRECISION,
            "glofasLon" DOUBLE PRECISION,
            "era5Zone" TEXT,
            "latestS2SceneId" TEXT,
            "latestWofsSceneId" TEXT,
            "updatedAt" TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS asset_footprints (
            "assetId" TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
            source TEXT NOT NULL,
            "osmId" TEXT NOT NULL,
            geometry TEXT NOT NULL,
            "fetchedAt" TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS eo_scenes (
            id TEXT NOT NULL,
            "aoiId" TEXT NOT NULL,
            provider TEXT NOT NULL,
            datetime TEXT NOT NULL,
            "cloudCover" DOUBLE PRECISION,
            bbox TEXT NOT NULL,
            "fetchedAt" TEXT NOT NULL,
            PRIMARY KEY (id, "aoiId")
          );

          CREATE TABLE IF NOT EXISTS fire_hotspots (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            title TEXT NOT NULL,
            lat DOUBLE PRECISION NOT NULL,
            lon DOUBLE PRECISION NOT NULL,
            "detectedAt" TEXT NOT NULL,
            confidence TEXT,
            frp DOUBLE PRECISION,
            "fetchedAt" TEXT NOT NULL,
            source TEXT,
            satellite TEXT,
            instrument TEXT,
            brightness DOUBLE PRECISION,
            brightness2 DOUBLE PRECISION,
            scan DOUBLE PRECISION,
            track DOUBLE PRECISION,
            "acqDate" TEXT,
            "acqTime" TEXT,
            version TEXT,
            daynight TEXT,
            attribution TEXT,
            "areaTag" TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_fire_hotspots_detected ON fire_hotspots("detectedAt" DESC);

          CREATE TABLE IF NOT EXISTS models_3d (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            "assetId" TEXT,
            format TEXT NOT NULL,
            "filePath" TEXT NOT NULL,
            "fileSizeBytes" BIGINT NOT NULL DEFAULT 0,
            lon DOUBLE PRECISION NOT NULL,
            lat DOUBLE PRECISION NOT NULL,
            "heightOffsetM" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "headingDeg" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "pitchDeg" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "rollDeg" DOUBLE PRECISION NOT NULL DEFAULT 0,
            scale DOUBLE PRECISION NOT NULL DEFAULT 1,
            "accuracyClass" TEXT NOT NULL DEFAULT 'approximate',
            "sourceNote" TEXT NOT NULL DEFAULT '',
            "createdAt" TEXT NOT NULL,
            "updatedAt" TEXT NOT NULL
          );

          ALTER TABLE observations ADD COLUMN IF NOT EXISTS soil_moisture DOUBLE PRECISION;
          ALTER TABLE simulation_runs ADD COLUMN IF NOT EXISTS "polygonResultsJson" TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS source TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS satellite TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS instrument TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS brightness DOUBLE PRECISION;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS brightness2 DOUBLE PRECISION;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS scan DOUBLE PRECISION;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS track DOUBLE PRECISION;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS "acqDate" TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS "acqTime" TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS version TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS daynight TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS attribution TEXT;
          ALTER TABLE fire_hotspots ADD COLUMN IF NOT EXISTS "areaTag" TEXT;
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

        const hasIon = Boolean(process.env.VITE_CESIUM_ION_TOKEN?.trim());
        const hasFirms = Boolean(process.env.FIRMS_MAP_KEY?.trim());
        const hasGoogleFlood = Boolean(process.env.GOOGLE_FLOOD_API_KEY?.trim());
        const geeSummary = getEarthEngineConfigSummary();
        const hasGeeConfig = geeSummary.configured;
        const nowIso = new Date().toISOString();
        for (const s of SEEDED_DATA_SOURCES) {
          const isGeeKey =
            s.key === 'google-earth-engine' ||
            s.key === 'google-dynamic-world' ||
            s.key === 'google-alphaearth' ||
            s.key === 'google-weathernext3';
          const initialStatus: DataSourceStatus =
            s.key === 'cesium-terrain'
              ? hasIon
                ? 'configured'
                : 'unavailable'
              : s.key === 'nasa-firms' && hasFirms
              ? 'configured'
              : s.key === 'google-flood' && hasGoogleFlood
              ? 'on-demand'
              : isGeeKey
              ? hasGeeConfig
                ? 'configured'
                : 'unavailable'
              : s.defaultStatus;
          const initialLastSync = s.defaultStatus === 'live' ? nowIso : null;
          await client.query(
            `INSERT INTO data_sources (
              key, name, category, mode, status, url, licence, attribution,
              "lastSyncAt", "lastError", "recordCount", "latencyMs", "feedsLayers", "feedsAssets"
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
            ON CONFLICT (key) DO UPDATE SET
              name = EXCLUDED.name,
              category = EXCLUDED.category,
              mode = EXCLUDED.mode,
              status = CASE
                WHEN data_sources.status = 'planned' THEN EXCLUDED.status
                WHEN data_sources.key = 'cesium-terrain' AND EXCLUDED.status = 'unavailable' THEN 'unavailable'
                WHEN data_sources.key = 'cesium-terrain' AND EXCLUDED.status = 'configured' AND data_sources.status = 'unavailable' THEN 'configured'
                WHEN data_sources.key = 'nasa-firms' AND EXCLUDED.status = 'configured' AND data_sources.status IN ('on-demand', 'unavailable') THEN 'configured'
                WHEN data_sources.key = 'google-flood' AND EXCLUDED.status = 'unavailable' AND data_sources.status != 'live' THEN EXCLUDED.status
                WHEN data_sources.key IN ('google-earth-engine', 'google-dynamic-world', 'google-alphaearth', 'google-weathernext3')
                  AND EXCLUDED.status = 'unavailable' AND data_sources.status IN ('configured', 'authenticated', 'error') THEN 'unavailable'
                WHEN data_sources.key IN ('google-earth-engine', 'google-dynamic-world', 'google-alphaearth', 'google-weathernext3')
                  AND EXCLUDED.status = 'configured' AND data_sources.status = 'unavailable' THEN 'configured'
                ELSE data_sources.status
              END,
              url = EXCLUDED.url,
              licence = EXCLUDED.licence,
              attribution = EXCLUDED.attribution,
              "feedsLayers" = EXCLUDED."feedsLayers",
              "feedsAssets" = EXCLUDED."feedsAssets"`,
            [
              s.key,
              s.name,
              s.category,
              s.mode,
              initialStatus,
              s.url,
              s.licence,
              s.attribution,
              initialLastSync,
              isGeeKey && !hasGeeConfig ? geeSummary.reason : null,
              s.defaultRecordCount,
              null,
              JSON.stringify(s.feedsLayers),
              JSON.stringify(s.feedsAssets),
            ]
          );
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

  async listDataSources(): Promise<DataSourceRecord[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM data_sources ORDER BY key ASC'
    );
    return res.rows.map(mapDataSourceRow);
  }

  async updateDataSourceState(
    key: string,
    patch: Partial<
      Pick<DataSourceRecord, 'status' | 'mode' | 'lastSyncAt' | 'lastError' | 'recordCount' | 'latencyMs'>
    >
  ): Promise<DataSourceRecord | null> {
    await this.init();
    const curRes = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM data_sources WHERE key = $1',
      [key]
    );
    if (!curRes.rows[0]) return null;
    const cur = mapDataSourceRow(curRes.rows[0]);
    const nextStatus = patch.status ?? cur.status;
    const nextMode = patch.mode ?? cur.mode;
    const nextLastSync = patch.lastSyncAt !== undefined ? patch.lastSyncAt : cur.lastSyncAt;
    const nextLastError = patch.lastError !== undefined ? patch.lastError : cur.lastError;
    const nextRecordCount = patch.recordCount !== undefined ? patch.recordCount : cur.recordCount;
    const nextLatencyMs = patch.latencyMs !== undefined ? patch.latencyMs : cur.latencyMs;

    await this.pool.query(
      `UPDATE data_sources
       SET status = $1, mode = $2, "lastSyncAt" = $3, "lastError" = $4, "recordCount" = $5, "latencyMs" = $6
       WHERE key = $7`,
      [nextStatus, nextMode, nextLastSync, nextLastError, nextRecordCount, nextLatencyMs, key]
    );
    const updated = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM data_sources WHERE key = $1',
      [key]
    );
    return updated.rows[0] ? mapDataSourceRow(updated.rows[0]) : null;
  }

  async upsertAssetLinks(rows: AssetLinkRecord[]): Promise<number> {
    if (rows.length === 0) return 0;
    await this.withTx(async (client) => {
      for (const r of rows) {
        await client.query(
          `INSERT INTO asset_links (
            "assetId", "h3Res4", "h3Res5", "catchmentId", "adm1Id", "adm2Id", "aoiId", "aoiStatus",
            "neededBoundarySource", "openMeteoLat", "openMeteoLon", "glofasLat", "glofasLon",
            "era5Zone", "latestS2SceneId", "latestWofsSceneId", "updatedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
          ON CONFLICT ("assetId") DO UPDATE SET
            "h3Res4" = EXCLUDED."h3Res4",
            "h3Res5" = EXCLUDED."h3Res5",
            "catchmentId" = EXCLUDED."catchmentId",
            "adm1Id" = EXCLUDED."adm1Id",
            "adm2Id" = EXCLUDED."adm2Id",
            "aoiId" = EXCLUDED."aoiId",
            "aoiStatus" = EXCLUDED."aoiStatus",
            "neededBoundarySource" = EXCLUDED."neededBoundarySource",
            "openMeteoLat" = EXCLUDED."openMeteoLat",
            "openMeteoLon" = EXCLUDED."openMeteoLon",
            "glofasLat" = EXCLUDED."glofasLat",
            "glofasLon" = EXCLUDED."glofasLon",
            "era5Zone" = EXCLUDED."era5Zone",
            "latestS2SceneId" = COALESCE(EXCLUDED."latestS2SceneId", asset_links."latestS2SceneId"),
            "latestWofsSceneId" = COALESCE(EXCLUDED."latestWofsSceneId", asset_links."latestWofsSceneId"),
            "updatedAt" = EXCLUDED."updatedAt"`,
          [
            r.assetId,
            r.h3Res4,
            r.h3Res5,
            r.catchmentId,
            r.adm1Id,
            r.adm2Id,
            r.aoiId,
            r.aoiStatus,
            r.neededBoundarySource,
            r.openMeteoLat,
            r.openMeteoLon,
            r.glofasLat,
            r.glofasLon,
            r.era5Zone,
            r.latestS2SceneId,
            r.latestWofsSceneId,
            r.updatedAt,
          ]
        );
      }
    });
    return rows.length;
  }

  async listAssetLinks(): Promise<AssetLinkRecord[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM asset_links ORDER BY "assetId" ASC'
    );
    return res.rows.map(mapAssetLinkRow);
  }

  async getAssetLink(assetId: string): Promise<AssetLinkRecord | null> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM asset_links WHERE "assetId" = $1',
      [assetId]
    );
    return res.rows[0] ? mapAssetLinkRow(res.rows[0]) : null;
  }

  async updateAssetLatestScenes(
    assetId: string,
    patch: { latestS2SceneId?: string | null; latestWofsSceneId?: string | null }
  ): Promise<void> {
    await this.init();
    const nowIso = new Date().toISOString();
    if (patch.latestS2SceneId !== undefined) {
      await this.pool.query(
        'UPDATE asset_links SET "latestS2SceneId" = $1, "updatedAt" = $2 WHERE "assetId" = $3',
        [patch.latestS2SceneId, nowIso, assetId]
      );
    }
    if (patch.latestWofsSceneId !== undefined) {
      await this.pool.query(
        'UPDATE asset_links SET "latestWofsSceneId" = $1, "updatedAt" = $2 WHERE "assetId" = $3',
        [patch.latestWofsSceneId, nowIso, assetId]
      );
    }
  }

  async upsertAssetFootprint(row: AssetFootprintRecord): Promise<void> {
    await this.init();
    await this.pool.query(
      `INSERT INTO asset_footprints ("assetId", source, "osmId", geometry, "fetchedAt")
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT ("assetId") DO UPDATE SET
         source = EXCLUDED.source,
         "osmId" = EXCLUDED."osmId",
         geometry = EXCLUDED.geometry,
         "fetchedAt" = EXCLUDED."fetchedAt"`,
      [row.assetId, row.source, row.osmId, JSON.stringify(row.geometry), row.fetchedAt]
    );
  }

  async listAssetFootprints(): Promise<AssetFootprintRecord[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM asset_footprints ORDER BY "assetId" ASC'
    );
    return res.rows.map(mapAssetFootprintRow);
  }

  async getAssetFootprint(assetId: string): Promise<AssetFootprintRecord | null> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM asset_footprints WHERE "assetId" = $1',
      [assetId]
    );
    return res.rows[0] ? mapAssetFootprintRow(res.rows[0]) : null;
  }

  async upsertEoScenes(rows: EoSceneRecord[]): Promise<number> {
    if (rows.length === 0) return 0;
    await this.withTx(async (client) => {
      for (const r of rows) {
        await client.query(
          `INSERT INTO eo_scenes (id, "aoiId", provider, datetime, "cloudCover", bbox, "fetchedAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id, "aoiId") DO UPDATE SET
             provider = EXCLUDED.provider,
             datetime = EXCLUDED.datetime,
             "cloudCover" = EXCLUDED."cloudCover",
             bbox = EXCLUDED.bbox,
             "fetchedAt" = EXCLUDED."fetchedAt"`,
          [r.id, r.aoiId, r.provider, r.datetime, r.cloudCover, JSON.stringify(r.bbox), r.fetchedAt]
        );
      }
    });
    return rows.length;
  }

  async listEoScenes(aoiId?: string): Promise<EoSceneRecord[]> {
    await this.init();
    const res = aoiId
      ? await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM eo_scenes WHERE "aoiId" = $1 ORDER BY datetime DESC',
          [aoiId]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM eo_scenes ORDER BY datetime DESC'
        );
    return res.rows.map(mapEoSceneRow);
  }

  private static readonly FIRE_UPSERT_SQL_PG = `
    INSERT INTO fire_hotspots (
      id, provider, title, lat, lon, "detectedAt", confidence, frp, "fetchedAt",
      source, satellite, instrument, brightness, brightness2, scan, track,
      "acqDate", "acqTime", version, daynight, attribution, "areaTag"
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
    ON CONFLICT (id) DO UPDATE SET
      provider = EXCLUDED.provider,
      title = EXCLUDED.title,
      lat = EXCLUDED.lat,
      lon = EXCLUDED.lon,
      "detectedAt" = EXCLUDED."detectedAt",
      confidence = EXCLUDED.confidence,
      frp = EXCLUDED.frp,
      "fetchedAt" = EXCLUDED."fetchedAt",
      source = EXCLUDED.source,
      satellite = EXCLUDED.satellite,
      instrument = EXCLUDED.instrument,
      brightness = EXCLUDED.brightness,
      brightness2 = EXCLUDED.brightness2,
      scan = EXCLUDED.scan,
      track = EXCLUDED.track,
      "acqDate" = EXCLUDED."acqDate",
      "acqTime" = EXCLUDED."acqTime",
      version = EXCLUDED.version,
      daynight = EXCLUDED.daynight,
      attribution = EXCLUDED.attribution,
      "areaTag" = EXCLUDED."areaTag"
    RETURNING (xmax = 0) AS is_insert
  `;

  async replaceFireHotspots(rows: FireHotspotRecord[]): Promise<number> {
    await this.withTx(async (client) => {
      await client.query('DELETE FROM fire_hotspots');
      for (const r of rows) {
        await client.query(PostgresDbAdapter.FIRE_UPSERT_SQL_PG, [...fireHotspotParams(r)]);
      }
    });
    return rows.length;
  }

  async upsertFireHotspots(rows: FireHotspotRecord[]): Promise<FireHotspotUpsertResult> {
    let inserted = 0;
    let updated = 0;
    let total = 0;
    await this.withTx(async (client) => {
      for (const r of rows) {
        const res = await client.query<{ is_insert: boolean }>(
          PostgresDbAdapter.FIRE_UPSERT_SQL_PG,
          [...fireHotspotParams(r)]
        );
        if (res.rows[0]?.is_insert) inserted++;
        else updated++;
      }
      const cntRes = await client.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM fire_hotspots');
      total = Number(cntRes.rows[0]?.cnt ?? 0);
    });
    return { inserted, updated, total };
  }

  async listFireHotspots(limit?: number): Promise<FireHotspotRecord[]> {
    await this.init();
    const safeLimit =
      typeof limit === 'number' && Number.isFinite(limit) && limit > 0
        ? Math.min(10000, Math.floor(limit))
        : null;
    const res = safeLimit
      ? await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM fire_hotspots ORDER BY "detectedAt" DESC LIMIT $1',
          [safeLimit]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM fire_hotspots ORDER BY "detectedAt" DESC'
        );
    return res.rows.map(mapFireHotspotRow);
  }

  private async syncModels3DSourceCountPg(): Promise<void> {
    const cntRes = await this.pool.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM models_3d');
    const cnt = Number(cntRes.rows[0]?.cnt ?? 0);
    await this.pool.query(
      `UPDATE data_sources SET "recordCount" = $1, "lastSyncAt" = COALESCE("lastSyncAt", $2) WHERE key = 'models-3d'`,
      [cnt, new Date().toISOString()]
    );
  }

  async insertModel3D(record: Model3DRecord): Promise<Model3DRecord> {
    await this.init();
    await this.pool.query(
      `INSERT INTO models_3d (
        id, name, "assetId", format, "filePath", "fileSizeBytes",
        lon, lat, "heightOffsetM", "headingDeg", "pitchDeg", "rollDeg", scale,
        "accuracyClass", "sourceNote", "createdAt", "updatedAt"
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        record.id,
        record.name,
        record.assetId,
        record.format,
        record.filePath,
        record.fileSizeBytes,
        record.lon,
        record.lat,
        record.heightOffsetM,
        record.headingDeg,
        record.pitchDeg,
        record.rollDeg,
        record.scale,
        record.accuracyClass,
        record.sourceNote,
        record.createdAt,
        record.updatedAt,
      ]
    );
    await this.syncModels3DSourceCountPg();
    return record;
  }

  async listModels3D(): Promise<Model3DRecord[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM models_3d ORDER BY "createdAt" DESC'
    );
    return res.rows.map(mapModel3DRow);
  }

  async getModel3D(id: string): Promise<Model3DRecord | null> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM models_3d WHERE id = $1',
      [id]
    );
    return res.rows[0] ? mapModel3DRow(res.rows[0]) : null;
  }

  async updateModel3D(id: string, patch: Model3DPatch): Promise<Model3DRecord | null> {
    const current = await this.getModel3D(id);
    if (!current) return null;
    const next: Model3DRecord = {
      ...current,
      name: patch.name !== undefined ? patch.name : current.name,
      assetId: patch.assetId !== undefined ? patch.assetId : current.assetId,
      lon: patch.lon !== undefined ? patch.lon : current.lon,
      lat: patch.lat !== undefined ? patch.lat : current.lat,
      heightOffsetM: patch.heightOffsetM !== undefined ? patch.heightOffsetM : current.heightOffsetM,
      headingDeg: patch.headingDeg !== undefined ? patch.headingDeg : current.headingDeg,
      pitchDeg: patch.pitchDeg !== undefined ? patch.pitchDeg : current.pitchDeg,
      rollDeg: patch.rollDeg !== undefined ? patch.rollDeg : current.rollDeg,
      scale: patch.scale !== undefined ? patch.scale : current.scale,
      accuracyClass: patch.accuracyClass !== undefined ? patch.accuracyClass : current.accuracyClass,
      sourceNote: patch.sourceNote !== undefined ? patch.sourceNote : current.sourceNote,
      updatedAt: new Date().toISOString(),
    };
    await this.pool.query(
      `UPDATE models_3d SET
        name = $1, "assetId" = $2, lon = $3, lat = $4, "heightOffsetM" = $5,
        "headingDeg" = $6, "pitchDeg" = $7, "rollDeg" = $8, scale = $9,
        "accuracyClass" = $10, "sourceNote" = $11, "updatedAt" = $12
       WHERE id = $13`,
      [
        next.name,
        next.assetId,
        next.lon,
        next.lat,
        next.heightOffsetM,
        next.headingDeg,
        next.pitchDeg,
        next.rollDeg,
        next.scale,
        next.accuracyClass,
        next.sourceNote,
        next.updatedAt,
        id,
      ]
    );
    return this.getModel3D(id);
  }

  async deleteModel3D(id: string): Promise<Model3DRecord | null> {
    const current = await this.getModel3D(id);
    if (!current) return null;
    await this.pool.query('DELETE FROM models_3d WHERE id = $1', [id]);
    await this.syncModels3DSourceCountPg();
    return current;
  }

  async getOverviewPayload(): Promise<OverviewPayload> {
    const [
      assets,
      allObs,
      allScores,
      alerts,
      lastIngest,
      dataSources,
      assetLinks,
      assetFootprints,
      fireHotspots,
    ] = await Promise.all([
      this.listAssets(),
      this.listObservations(),
      this.listRiskScores(),
      this.listAlerts(),
      this.getLastIngestRun(),
      this.listDataSources(),
      this.listAssetLinks(),
      this.listAssetFootprints(),
      this.listFireHotspots(2500),
    ]);
    return buildOverviewFromParts(
      assets,
      allObs,
      allScores,
      alerts,
      lastIngest,
      dataSources,
      assetLinks,
      assetFootprints,
      fireHotspots
    );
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
