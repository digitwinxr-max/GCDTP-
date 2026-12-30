/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PolygonColorMetric } from '../utils/colorRamps';
import type {
  AssetRecord,
  PolygonLayerId,
  PolygonRiskRecord,
  SimulationRunRecord,
} from '../types/gcdtp';

export function computeViewReadouts(params: {
  getRecordsForLayerDate: (
    layer: PolygonLayerId,
    date: string,
    res5PolygonIds?: string[],
    simRun?: SimulationRunRecord | null,
    simDayIndex?: number
  ) => Map<string, PolygonRiskRecord>;
  activeDate: string;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  simulationScoresByAsset?: Record<string, number> | null;
  assets: AssetRecord[];
}) {
  const {
    getRecordsForLayerDate,
    activeDate,
    effectiveSimRun,
    simDayIndex,
    simulationScoresByAsset,
    assets,
  } = params;

  const adm1Ranking = Array.from(
    getRecordsForLayerDate('adm1', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  ).sort((a, b) => b.drought - a.drought);

  const catRecs = Array.from(
    getRecordsForLayerDate('catchments', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  );
  const catchmentSummary =
    catRecs.length > 0
      ? {
          count: catRecs.length,
          peak: [...catRecs].sort((a, b) => (b.inflowM3s ?? 0) - (a.inflowM3s ?? 0))[0],
          avgStore: Number(
            (catRecs.reduce((acc, r) => acc + (r.waterStoreMm ?? 0), 0) / catRecs.length).toFixed(1)
          ),
        }
      : null;

  const h3Recs = Array.from(
    getRecordsForLayerDate('h3-res4', activeDate, undefined, effectiveSimRun, simDayIndex).values()
  );
  const hotHexCount = h3Recs.filter((r) => (r.anomalyC ?? 0) > 5.0).length;
  const peakAnom = h3Recs.reduce((mx, r) => Math.max(mx, r.anomalyC ?? -99), -99);
  const engScore =
    simulationScoresByAsset?.['ENG-001'] ??
    assets.find((a) => a.asset.id === 'ENG-001')?.score?.compositeRisk ??
    45;
  const estTmax = peakAnom > -50 ? Number((32.5 + Math.max(0, peakAnom)).toFixed(1)) : 35.0;
  const deratePct = estTmax > 35 ? Number(Math.min(18, (estTmax - 35) * 1.45).toFixed(1)) : 0;

  return {
    adm1Ranking,
    catchmentSummary,
    heatAdvisory: {
      hotHexCount,
      peakAnom: peakAnom > -50 ? peakAnom : 0,
      estTmax,
      deratePct,
      engScore,
    },
  };
}

export function buildRenderedLayersList(params: {
  showDestineGrid?: boolean;
  destineMetric?: 'tempAnomaly' | 'precipAnomaly' | 'tempC';
  destineCellCount?: number;
  destineLatestMonth?: string | null;
  destineLoading?: boolean;
  destineError?: string | null;
  showH3: boolean;
  h3Metric: PolygonColorMetric;
  activeH3Resolution: 4 | 5;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  activeDate: string;
  h3Source?: string | null;
  showCatchments: boolean;
  catchmentsSource?: string | null;
  showAdm1: boolean;
  adm1Metric: PolygonColorMetric;
  adm1Source?: string | null;
  showRivers: boolean;
  showFootprints: boolean;
  footprintCount?: number;
  showRealS2: boolean;
  s2SceneReady: boolean;
  s2Mode: 'visual' | 'ndvi';
  showWofsObservedWater: boolean;
  wofsDate?: string | null;
  hasWofsTemplate: boolean;
  showChirpsRainfall: boolean;
  chirpsDate?: string | null;
  chirpsReady: boolean;
  showOsmContext: boolean;
  osmOk: boolean;
  osmCached?: boolean;
  showHistoricalWaterExtent: boolean;
  showNotwaneRiverAndCatchment: boolean;
  showWeatherNodes: boolean;
  weatherDate?: string | null;
  weatherSourceNote?: string;
  showFires?: boolean;
  fireVisibleCount?: number;
  fireTotalCount?: number;
  fireStatus?: string | null;
}) {
  const items: Array<{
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
    metricMode?: PolygonColorMetric;
    destineMetric?: 'tempAnomaly' | 'precipAnomaly' | 'tempC';
    sourceNote?: string;
  }> = [];

  if (params.showDestineGrid) {
    const metric = params.destineMetric ?? 'tempAnomaly';
    const metricMode: PolygonColorMetric =
      metric === 'precipAnomaly' ? 'precipAnomaly' : metric === 'tempC' ? 'tempC' : 'heat';
    items.push({
      id: 'destine-era5-grid',
      kind: 'destine-grid',
      name: 'Climate Reanalysis Heatmap',
      category: 'Climate & Atmospheric Data',
      statusLabel: params.destineLoading
        ? 'Loading grid...'
        : params.destineError
        ? 'Unavailable'
        : params.destineCellCount
        ? `${params.destineCellCount} cells · ${params.destineLatestMonth ?? 'ERA5-Land'}`
        : 'ERA5-Land 0.5°',
      metricMode,
      destineMetric: metric,
      sourceNote: 'GCDTP Climate Reanalysis · era5-land-monthly-v0 (0.5° Botswana grid)',
    });
  }

  if (params.showH3) {
    items.push({
      id: params.h3Metric === 'heat' ? 'h3-heat-anomaly' : 'h3-drought',
      kind: 'polygon-risk',
      name: params.h3Metric === 'heat' ? 'ERA5 Heat Anomaly' : 'H3 Drought Grid',
      category: 'DB Polygons',
      statusLabel: `Res-${params.activeH3Resolution} · ${
        params.effectiveSimRun ? `Sim D${params.simDayIndex + 1}` : params.activeDate
      }`,
      metricMode: params.h3Metric,
      sourceNote: params.h3Source || 'SQLite polygon_risk',
    });
  }
  if (params.showCatchments) {
    items.push({
      id: 'catchments-flood',
      kind: 'polygon-risk',
      name: 'Catchments Flood Risk',
      category: 'HydroBASINS L7',
      statusLabel: params.effectiveSimRun ? `Sim D${params.simDayIndex + 1}` : params.activeDate,
      metricMode: 'flood',
      sourceNote: params.catchmentsSource || 'HydroBASINS L7 + GloFAS',
    });
  }
  if (params.showAdm1) {
    items.push({
      id: 'adm1-choropleth',
      kind: 'polygon-risk',
      name: 'ADM1 Districts',
      category: 'Boundaries',
      statusLabel: `10 districts · ${params.activeDate}`,
      metricMode: params.adm1Metric,
      sourceNote: params.adm1Source || 'geoBoundaries + Open-Meteo',
    });
  }
  if (params.showRivers) {
    items.push({
      id: 'rivers-hydrorivers',
      kind: 'hydro-rivers',
      name: 'HydroRIVERS',
      category: 'Hydrology',
      statusLabel: '3,000 reaches',
    });
  }
  if (params.showFootprints) {
    items.push({
      id: 'asset-footprints',
      kind: 'asset-footprints',
      name: 'Asset Footprints',
      category: 'OSM Polygons (DB)',
      statusLabel:
        typeof params.footprintCount === 'number' && params.footprintCount > 0
          ? `${params.footprintCount} footprints`
          : 'DB footprints',
    });
  }
  if (params.showRealS2 && params.s2SceneReady) {
    items.push({
      id: 'sentinel-2-l2a',
      kind: 's2',
      name: 'Sentinel-2 L2A',
      category: 'Earth observation',
      statusLabel: params.s2Mode === 'ndvi' ? 'NDVI' : 'True Color',
    });
  }
  if (params.showWofsObservedWater && params.hasWofsTemplate && params.wofsDate) {
    items.push({
      id: 'wofs-observed-water',
      kind: 'wofs',
      name: 'Observed surface water',
      category: 'Hydrology',
      statusLabel: params.wofsDate,
    });
  }
  if (params.showChirpsRainfall && params.chirpsReady) {
    items.push({
      id: 'chirps-rainfall',
      kind: 'chirps',
      name: 'CHIRPS rainfall',
      category: 'Rainfall',
      statusLabel: params.chirpsDate || 'Catchment',
    });
  }
  if (params.showOsmContext && params.osmOk) {
    items.push({
      id: 'osm-context',
      kind: 'osm',
      name: 'Local OSM context',
      category: 'Infrastructure',
      statusLabel: params.osmCached ? 'Cached' : 'Loaded',
    });
  }
  if (params.showHistoricalWaterExtent) {
    items.push({
      id: 'historical-water-extent',
      kind: 'water-extent',
      name: 'Dam historical extent',
      category: 'Hydrology',
      statusLabel: 'Historical',
    });
  }
  if (params.showNotwaneRiverAndCatchment) {
    items.push({
      id: 'notwane-river-catchment',
      kind: 'river-catchment',
      name: 'Notwane catchment',
      category: 'Hydrology',
      statusLabel: 'Static',
    });
  }
  if (params.showWeatherNodes && params.weatherDate) {
    items.push({
      id: 'db-weather-stations',
      kind: 'weather',
      name: 'Weather stations',
      category: 'Weather',
      statusLabel: params.weatherDate,
      sourceNote: params.weatherSourceNote,
    });
  }
  if (params.showFires) {
    const visible = params.fireVisibleCount ?? 0;
    const total = params.fireTotalCount ?? 0;
    const fireLabel =
      params.fireStatus === 'error' || params.fireStatus === 'failed'
        ? 'Error'
        : total === 0 && params.fireStatus === 'live'
        ? '0 detections'
        : total === 0
        ? 'None stored'
        : `${visible.toLocaleString()} of ${total.toLocaleString()}`;
    items.push({
      id: 'active-fires',
      kind: 'fires',
      name: 'Active fires',
      category: 'Thermal / Wildfire',
      statusLabel: fireLabel,
      sourceNote: 'NASA FIRMS (VIIRS/MODIS) / EONET',
    });
  }
  return items;
}

export function buildGlobeRenderedLayers(args: {
  showDestineGrid?: boolean;
  destineMetric?: 'tempAnomaly' | 'precipAnomaly' | 'tempC';
  destineCellCount?: number;
  destineLatestMonth?: string | null;
  destineLoading?: boolean;
  destineError?: string | null;
  showH3: boolean;
  h3Metric: PolygonColorMetric;
  activeH3Resolution: 4 | 5;
  effectiveSimRun: SimulationRunRecord | null;
  simDayIndex: number;
  activeDate: string;
  h3Source?: string | null;
  showCatchments: boolean;
  catchmentsSource?: string | null;
  showAdm1: boolean;
  adm1Metric: PolygonColorMetric;
  adm1Source?: string | null;
  showRivers: boolean;
  showFootprints: boolean;
  footprintCount?: number;
  s2: { showRealS2: boolean; s2Scene: any; selectedAoi: any; s2Mode: 'visual' | 'ndvi' };
  hydro: {
    showWofsObservedWater: boolean;
    hydroStatus: any;
    showChirpsRainfall: boolean;
    showOsmContext: boolean;
    osmData: any;
    showHistoricalWaterExtent: boolean;
    showNotwaneRiverAndCatchment: boolean;
  };
  showWeatherNodes: boolean;
  weatherNodes: { date: string; source: string; fetchedAt: string } | null;
  showFires?: boolean;
  fireVisibleCount?: number;
  fireTotalCount?: number;
  fireStatus?: string | null;
}) {
  const { s2, hydro, weatherNodes } = args;
  return buildRenderedLayersList({
    showDestineGrid: args.showDestineGrid,
    destineMetric: args.destineMetric,
    destineCellCount: args.destineCellCount,
    destineLatestMonth: args.destineLatestMonth,
    destineLoading: args.destineLoading,
    destineError: args.destineError,
    showH3: args.showH3,
    h3Metric: args.h3Metric,
    activeH3Resolution: args.activeH3Resolution,
    effectiveSimRun: args.effectiveSimRun,
    simDayIndex: args.simDayIndex,
    activeDate: args.activeDate,
    h3Source: args.h3Source,
    showCatchments: args.showCatchments,
    catchmentsSource: args.catchmentsSource,
    showAdm1: args.showAdm1,
    adm1Metric: args.adm1Metric,
    adm1Source: args.adm1Source,
    showRivers: args.showRivers,
    showFootprints: args.showFootprints,
    footprintCount: args.footprintCount,
    showRealS2: s2.showRealS2,
    s2SceneReady: Boolean(s2.s2Scene && s2.selectedAoi?.geometry),
    s2Mode: s2.s2Mode,
    showWofsObservedWater: hydro.showWofsObservedWater,
    wofsDate: hydro.hydroStatus?.wofs.renderableWmsScene?.date,
    hasWofsTemplate: Boolean(hydro.hydroStatus?.wofs.wmsGetMapTemplate),
    showChirpsRainfall: hydro.showChirpsRainfall,
    chirpsDate: hydro.hydroStatus?.chirpsRamp?.observationDate,
    chirpsReady: Boolean(
      hydro.hydroStatus?.chirpsRamp &&
        hydro.hydroStatus.chirpsRamp.status !== 'unavailable' &&
        ((hydro.hydroStatus.chirpsRamp.cells?.length ?? 0) > 0 ||
          (hydro.hydroStatus.chirpsRamp.regionalCells?.length ?? 0) > 0)
    ),
    showOsmContext: hydro.showOsmContext,
    osmOk: hydro.osmData?.status === 'ok',
    osmCached: hydro.osmData?.cached,
    showHistoricalWaterExtent: hydro.showHistoricalWaterExtent,
    showNotwaneRiverAndCatchment: hydro.showNotwaneRiverAndCatchment,
    showWeatherNodes: args.showWeatherNodes,
    weatherDate: weatherNodes?.date,
    weatherSourceNote: weatherNodes
      ? `${weatherNodes.source} · ${weatherNodes.fetchedAt.slice(0, 16).replace('T', ' ')}`
      : undefined,
    showFires: args.showFires,
    fireVisibleCount: args.fireVisibleCount,
    fireTotalCount: args.fireTotalCount,
    fireStatus: args.fireStatus,
  });
}
