import { enrichTwinAsset } from './assetMetadata.ts';
import type {
  AssetCoverageReport,
  AssetLinkRecord,
  AssetObservedSnapshot,
  AssetRiskScore,
  EvaluatedSectorIndicator,
  SectorDomainId,
  SectorDomainMeta,
  SimulationRunRecord,
  TwinAsset,
} from '../types/gcdtp.ts';

export const SECTOR_DOMAINS: SectorDomainMeta[] = [
  {
    id: 'mining-infrastructure',
    label: 'Mining & Infrastructure',
    shortLabel: 'Mining',
    backendSectorId: 'mining',
    description: 'Heat stress, extreme rainfall exposure, wind gusts, terrain access, and asset-boundary readiness.',
  },
  {
    id: 'agriculture-food-security',
    label: 'Agriculture & Food Security',
    shortLabel: 'Agriculture',
    backendSectorId: 'agriculture',
    description: 'Rainfall accumulation, evapotranspiration (ET0), drought pressure, soil-moisture balance, and crop gaps.',
  },
  {
    id: 'renewable-energy',
    label: 'Renewable Energy',
    shortLabel: 'Energy',
    backendSectorId: 'energy',
    description: 'Ambient thermal derating exposure, point-level wind speeds, weather extremes, and bankable-yield gaps.',
  },
  {
    id: 'climate-intelligence',
    label: 'Climate Intelligence',
    shortLabel: 'Climate',
    backendSectorId: null,
    description: 'Observed vs forecast temperatures, precipitation totals, ERA5-Land reanalysis access, and CMIP6 projections.',
  },
  {
    id: 'water-resources',
    label: 'Water Resources',
    shortLabel: 'Water',
    backendSectorId: 'water',
    description: 'Water balance store, flood/drought indices, river discharge, catchment linkage, and surface-water extent.',
  },
];

export interface SectorIndicatorEvaluationContext {
  asset: TwinAsset;
  link: AssetLinkRecord | null;
  latestScore: AssetRiskScore | null;
  observations: AssetObservedSnapshot;
  coverage: AssetCoverageReport;
  simulationRuns: SimulationRunRecord[];
}

interface IndicatorSpec {
  id: string;
  domain: SectorDomainId;
  label: string;
  variable: string;
  unit: string;
  sourceKey: string;
  evaluate: (ctx: SectorIndicatorEvaluationContext) => EvaluatedSectorIndicator;
}

function sourceByKey(ctx: SectorIndicatorEvaluationContext, key: string) {
  return ctx.coverage.sources.find((s) => s.sourceKey === key);
}

function fmtNum(val: number | null | undefined, digits = 1, unit = ''): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Unavailable';
  const rounded = Number(val.toFixed(digits));
  return unit ? `${rounded} ${unit}` : String(rounded);
}

function makeUnavailable(
  spec: Pick<IndicatorSpec, 'id' | 'domain' | 'label' | 'variable' | 'unit' | 'sourceKey'>,
  source: string,
  coverageLabel: string,
  unavailableReason: string,
  caveat?: string
): EvaluatedSectorIndicator {
  return {
    id: spec.id,
    domain: spec.domain,
    label: spec.label,
    variable: spec.variable,
    unit: spec.unit,
    classification: 'unavailable',
    status: 'unavailable',
    value: null,
    formattedValue: 'Unavailable',
    source,
    sourceKey: spec.sourceKey,
    timestamp: null,
    coverageLabel,
    unavailableReason,
    caveat,
  };
}

function latestAssetSimPoint(ctx: SectorIndicatorEvaluationContext) {
  for (const run of ctx.simulationRuns) {
    const matching = run.results.filter((pt) => pt.assetId === ctx.asset.id);
    if (matching.length > 0) {
      const peak = matching.reduce((best, cur) =>
        cur.compositeRisk > best.compositeRisk ? cur : best
      );
      return { run, peak };
    }
  }
  return null;
}

export const SECTOR_INDICATOR_SPECS: IndicatorSpec[] = [
  // ── MINING & INFRASTRUCTURE ───────────────────────────────────────────────
  {
    id: 'min-heat-index',
    domain: 'mining-infrastructure',
    label: 'Thermal & Equipment Heat Index',
    variable: 'heatIndex',
    unit: '/100',
    sourceKey: 'polygon-risk',
    evaluate: (ctx) => {
      const sc = ctx.latestScore;
      if (!sc) {
        return makeUnavailable(
          { id: 'min-heat-index', domain: 'mining-infrastructure', label: 'Thermal & Equipment Heat Index', variable: 'heatIndex', unit: '/100', sourceKey: 'polygon-risk' },
          'GCDTP Risk Engine',
          'Asset score missing',
          'No computed heat risk index stored for this asset yet.'
        );
      }
      return {
        id: 'min-heat-index',
        domain: 'mining-infrastructure',
        label: 'Thermal & Equipment Heat Index',
        variable: 'heatIndex',
        unit: '/100',
        classification: sc.isForecast ? 'forecast' : 'observed',
        status: 'available',
        value: sc.heatIndex,
        formattedValue: `${sc.heatIndex}/100`,
        source: 'GCDTP Risk Engine (Open-Meteo Tmax)',
        sourceKey: 'polygon-risk',
        timestamp: sc.date,
        coverageLabel: ctx.asset.sensitivityIsPlaceholder ? 'Point · placeholder sensitivity' : 'Point · calibrated',
        caveat: ctx.asset.sensitivityIsPlaceholder
          ? `Threshold ${ctx.asset.heatThresholdC}°C is a default placeholder pending site calibration.`
          : undefined,
      };
    },
  },
  {
    id: 'min-flood-index',
    domain: 'mining-infrastructure',
    label: 'Pit / Haul-Road Flood Index',
    variable: 'floodIndex',
    unit: '/100',
    sourceKey: 'polygon-risk',
    evaluate: (ctx) => {
      const sc = ctx.latestScore;
      if (!sc) {
        return makeUnavailable(
          { id: 'min-flood-index', domain: 'mining-infrastructure', label: 'Pit / Haul-Road Flood Index', variable: 'floodIndex', unit: '/100', sourceKey: 'polygon-risk' },
          'GCDTP Risk Engine',
          'Asset score missing',
          'No computed flood risk index stored for this asset yet.'
        );
      }
      return {
        id: 'min-flood-index',
        domain: 'mining-infrastructure',
        label: 'Pit / Haul-Road Flood Index',
        variable: 'floodIndex',
        unit: '/100',
        classification: sc.isForecast ? 'forecast' : 'observed',
        status: 'available',
        value: sc.floodIndex,
        formattedValue: `${sc.floodIndex}/100`,
        source: 'GCDTP Risk Engine (Open-Meteo precip)',
        sourceKey: 'polygon-risk',
        timestamp: sc.date,
        coverageLabel: `Threshold ${ctx.asset.floodThresholdMm} mm`,
        caveat: 'Proxy water-balance index; not a calibrated 2D hydraulic flood depth model.',
      };
    },
  },
  {
    id: 'min-wind-peak',
    domain: 'mining-infrastructure',
    label: 'Observed Peak Daily Wind Gust',
    variable: 'windMaxKmh',
    unit: 'km/h',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const val = ctx.observations.historicalStats.peakWindMaxKmh;
      if (val === null) {
        return makeUnavailable(
          { id: 'min-wind-peak', domain: 'mining-infrastructure', label: 'Observed Peak Daily Wind Gust', variable: 'windMaxKmh', unit: 'km/h', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null daily max wind values stored for this asset.'
        );
      }
      return {
        id: 'min-wind-peak',
        domain: 'mining-infrastructure',
        label: 'Observed Peak Daily Wind Gust',
        variable: 'windMaxKmh',
        unit: 'km/h',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 1, 'km/h'),
        source: 'Open-Meteo Daily Archive',
        sourceKey: 'open-meteo-forecast',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: `Point · ${ctx.observations.observedWindowDays}d window`,
      };
    },
  },
  {
    id: 'min-boundary-status',
    domain: 'mining-infrastructure',
    label: 'Site Polygon / AOI Verification',
    variable: 'aoiStatus',
    unit: 'status',
    sourceKey: 'pc-sentinel2',
    evaluate: (ctx) => {
      const aoiStatus = ctx.link?.aoiStatus ?? 'pending';
      return {
        id: 'min-boundary-status',
        domain: 'mining-infrastructure',
        label: 'Site Polygon / AOI Verification',
        variable: 'aoiStatus',
        unit: 'status',
        classification: 'observed',
        status: 'available',
        value: aoiStatus,
        formattedValue:
          aoiStatus === 'verified'
            ? 'Verified AOI'
            : aoiStatus === 'osm-unofficial'
            ? 'Unofficial OSM'
            : 'Pending boundary',
        source: 'GCDTP Lineage Registry',
        sourceKey: 'pc-sentinel2',
        timestamp: ctx.link?.updatedAt?.slice(0, 10) ?? null,
        coverageLabel: ctx.asset.coordApprox ? 'Approximate centroid' : 'Verified coordinates',
        caveat: ctx.link?.neededBoundarySource ?? undefined,
      };
    },
  },
  {
    id: 'min-tailings-geotech',
    domain: 'mining-infrastructure',
    label: 'Tailings Piezometric / Geotechnical Stability',
    variable: 'porePressureKpa',
    unit: 'kPa',
    sourceKey: 'site-sensors',
    evaluate: () =>
      makeUnavailable(
        { id: 'min-tailings-geotech', domain: 'mining-infrastructure', label: 'Tailings Piezometric / Geotechnical Stability', variable: 'porePressureKpa', unit: 'kPa', sourceKey: 'site-sensors' },
        'Operator SCADA / InSAR',
        'No connector',
        'No operator geotechnical sensor feed or calibrated InSAR displacement series is connected.'
      ),
  },

  // ── AGRICULTURE & FOOD SECURITY ───────────────────────────────────────────
  {
    id: 'agr-precip-total',
    domain: 'agriculture-food-security',
    label: 'Cumulative Observed Rainfall',
    variable: 'precipMm',
    unit: 'mm',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const val = ctx.observations.historicalStats.totalPrecipMm;
      if (val === null) {
        return makeUnavailable(
          { id: 'agr-precip-total', domain: 'agriculture-food-security', label: 'Cumulative Observed Rainfall', variable: 'precipMm', unit: 'mm', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null observed precipitation records stored for this asset.'
        );
      }
      return {
        id: 'agr-precip-total',
        domain: 'agriculture-food-security',
        label: 'Cumulative Observed Rainfall',
        variable: 'precipMm',
        unit: 'mm',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 1, 'mm'),
        source: 'Open-Meteo Daily Archive',
        sourceKey: 'open-meteo-forecast',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: `${ctx.observations.observedWindowDays} observed days`,
      };
    },
  },
  {
    id: 'agr-et0-mean',
    domain: 'agriculture-food-security',
    label: 'Mean Reference Evapotranspiration (ET₀)',
    variable: 'et0Mm',
    unit: 'mm/day',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const val = ctx.observations.historicalStats.meanEt0Mm;
      if (val === null) {
        return makeUnavailable(
          { id: 'agr-et0-mean', domain: 'agriculture-food-security', label: 'Mean Reference Evapotranspiration (ET₀)', variable: 'et0Mm', unit: 'mm/day', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null FAO-56 ET₀ values stored for this asset.'
        );
      }
      return {
        id: 'agr-et0-mean',
        domain: 'agriculture-food-security',
        label: 'Mean Reference Evapotranspiration (ET₀)',
        variable: 'et0Mm',
        unit: 'mm/day',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 2, 'mm/d'),
        source: 'Open-Meteo Daily Archive (ET₀)',
        sourceKey: 'open-meteo-forecast',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: `${ctx.observations.observedWindowDays} observed days`,
      };
    },
  },
  {
    id: 'agr-drought-index',
    domain: 'agriculture-food-security',
    label: 'Agricultural Drought Risk Index',
    variable: 'droughtIndex',
    unit: '/100',
    sourceKey: 'polygon-risk',
    evaluate: (ctx) => {
      const sc = ctx.latestScore;
      if (!sc) {
        return makeUnavailable(
          { id: 'agr-drought-index', domain: 'agriculture-food-security', label: 'Agricultural Drought Risk Index', variable: 'droughtIndex', unit: '/100', sourceKey: 'polygon-risk' },
          'GCDTP Risk Engine',
          'Asset score missing',
          'No drought index score computed for this asset yet.'
        );
      }
      return {
        id: 'agr-drought-index',
        domain: 'agriculture-food-security',
        label: 'Agricultural Drought Risk Index',
        variable: 'droughtIndex',
        unit: '/100',
        classification: sc.isForecast ? 'forecast' : 'observed',
        status: 'available',
        value: sc.droughtIndex,
        formattedValue: `${sc.droughtIndex}/100`,
        source: 'GCDTP Water-Balance Engine',
        sourceKey: 'polygon-risk',
        timestamp: sc.date,
        coverageLabel: `Soil capacity ${ctx.asset.soilCapacityMm} mm`,
      };
    },
  },
  {
    id: 'agr-chirps-mask',
    domain: 'agriculture-food-security',
    label: 'CHIRPS Botswana Rainfall Mask',
    variable: 'chirpsPrecipMm',
    unit: 'mm',
    sourceKey: 'chirps-prelim',
    evaluate: (ctx) => {
      const chirps = sourceByKey(ctx, 'chirps-prelim');
      if (!chirps || chirps.spatialIntersection.status === 'outside-coverage') {
        return makeUnavailable(
          { id: 'agr-chirps-mask', domain: 'agriculture-food-security', label: 'CHIRPS Botswana Rainfall Mask', variable: 'chirpsPrecipMm', unit: 'mm', sourceKey: 'chirps-prelim' },
          'CHC CHIRPS v2/v3',
          'Botswana ADM0 only',
          chirps?.reason ?? 'Asset lies outside the Botswana ADM0-masked CHIRPS extraction layer.'
        );
      }
      if (chirps.status === 'unavailable' || chirps.status === 'restricted') {
        return makeUnavailable(
          { id: 'agr-chirps-mask', domain: 'agriculture-food-security', label: 'CHIRPS Botswana Rainfall Mask', variable: 'chirpsPrecipMm', unit: 'mm', sourceKey: 'chirps-prelim' },
          'CHC CHIRPS v2/v3',
          'Botswana ADM0',
          chirps.reason
        );
      }
      return {
        id: 'agr-chirps-mask',
        domain: 'agriculture-food-security',
        label: 'CHIRPS Botswana Rainfall Mask',
        variable: 'chirpsPrecipMm',
        unit: 'mm',
        classification: 'observed',
        status: 'available',
        value: 'On-demand',
        formattedValue: 'Eligible (on-demand)',
        source: 'CHC CHIRPS v2/v3 (/api/chirps/rainfall)',
        sourceKey: 'chirps-prelim',
        timestamp: chirps.temporalAvailability.lastSyncAt,
        coverageLabel: 'Botswana ADM0 masked grid',
        caveat: 'Open CHIRPS rainfall analytics in Simulation Lab or Climate Explorer for daily/monthly raster totals.',
      };
    },
  },
  {
    id: 'agr-crop-yield',
    domain: 'agriculture-food-security',
    label: 'Crop Yield & Phenology Forecast',
    variable: 'yieldTonHa',
    unit: 't/ha',
    sourceKey: 'crop-model',
    evaluate: () =>
      makeUnavailable(
        { id: 'agr-crop-yield', domain: 'agriculture-food-security', label: 'Crop Yield & Phenology Forecast', variable: 'yieldTonHa', unit: 't/ha', sourceKey: 'crop-model' },
        'Crop Phenology / Yield Model',
        'Not connected',
        'Calibrated crop-yield modeling, planting-date surveys, and verified NDVI time series are not integrated yet.'
      ),
  },

  // ── RENEWABLE ENERGY ──────────────────────────────────────────────────────
  {
    id: 'eng-temp-peak',
    domain: 'renewable-energy',
    label: 'Peak Ambient Temperature (PV Derating Proxy)',
    variable: 'tempMaxC',
    unit: '°C',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const val = ctx.observations.historicalStats.peakTempMaxC;
      if (val === null) {
        return makeUnavailable(
          { id: 'eng-temp-peak', domain: 'renewable-energy', label: 'Peak Ambient Temperature (PV Derating Proxy)', variable: 'tempMaxC', unit: '°C', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null daily maximum temperatures stored for this asset.'
        );
      }
      return {
        id: 'eng-temp-peak',
        domain: 'renewable-energy',
        label: 'Peak Ambient Temperature (PV Derating Proxy)',
        variable: 'tempMaxC',
        unit: '°C',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 1, '°C'),
        source: 'Open-Meteo Daily Archive',
        sourceKey: 'open-meteo-forecast',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: `${ctx.observations.observedWindowDays} observed days`,
        caveat: 'Ambient air temperature proxy; does not replace measured PV module cell temperature.',
      };
    },
  },
  {
    id: 'eng-wind-point',
    domain: 'renewable-energy',
    label: 'Point-Level Daily Max Wind Speed (10 m)',
    variable: 'windMaxKmh',
    unit: 'km/h',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const obs = ctx.observations.latestObserved;
      const val = obs?.windMaxKmh ?? ctx.observations.historicalStats.peakWindMaxKmh;
      if (val === null) {
        return makeUnavailable(
          { id: 'eng-wind-point', domain: 'renewable-energy', label: 'Point-Level Daily Max Wind Speed (10 m)', variable: 'windMaxKmh', unit: 'km/h', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null 10 m wind speed observations available for this asset.'
        );
      }
      return {
        id: 'eng-wind-point',
        domain: 'renewable-energy',
        label: 'Point-Level Daily Max Wind Speed (10 m)',
        variable: 'windMaxKmh',
        unit: 'km/h',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 1, 'km/h'),
        source: 'Open-Meteo Daily Archive (10 m wind)',
        sourceKey: 'open-meteo-forecast',
        timestamp: obs?.date ?? ctx.observations.latestObservedDate,
        coverageLabel: 'Point-level (10 m height)',
        caveat: 'Surface 10 m point reading; turbine hub-height wind profiles (80–120 m) require met-mast or reanalysis hub-height data.',
      };
    },
  },
  {
    id: 'eng-forecast-heat',
    domain: 'renewable-energy',
    label: 'Forecast Max Ambient Temperature',
    variable: 'tempMaxC',
    unit: '°C',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const fc = ctx.observations.latestForecast;
      if (!fc || fc.tempMaxC === null) {
        return makeUnavailable(
          { id: 'eng-forecast-heat', domain: 'renewable-energy', label: 'Forecast Max Ambient Temperature', variable: 'tempMaxC', unit: '°C', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Forecast',
          'Point grid',
          'No forecast temperature values stored for this asset.'
        );
      }
      return {
        id: 'eng-forecast-heat',
        domain: 'renewable-energy',
        label: 'Forecast Max Ambient Temperature',
        variable: 'tempMaxC',
        unit: '°C',
        classification: 'forecast',
        status: 'available',
        value: fc.tempMaxC,
        formattedValue: fmtNum(fc.tempMaxC, 1, '°C'),
        source: 'Open-Meteo Forecast',
        sourceKey: 'open-meteo-forecast',
        timestamp: fc.date,
        coverageLabel: `${ctx.observations.forecastWindowDays}d forecast horizon`,
      };
    },
  },
  {
    id: 'eng-wind-grid-tile',
    domain: 'renewable-energy',
    label: 'Gridded Wind-Field Raster Overlay',
    variable: 'windFieldRaster',
    unit: 'm/s',
    sourceKey: 'wind-grid-tile',
    evaluate: () =>
      makeUnavailable(
        { id: 'eng-wind-grid-tile', domain: 'renewable-energy', label: 'Gridded Wind-Field Raster Overlay', variable: 'windFieldRaster', unit: 'm/s', sourceKey: 'wind-grid-tile' },
        'Gridded Wind Layer',
        'No active raster tile',
        'Platform connectors do not currently publish a gridded wind-field map overlay. Only point-level 10 m max wind speeds are available.'
      ),
  },
  {
    id: 'eng-bankable-yield',
    domain: 'renewable-energy',
    label: 'Bankable P50 / P90 Solar or Wind Yield',
    variable: 'generationMwh',
    unit: 'MWh/yr',
    sourceKey: 'scada-yield',
    evaluate: () =>
      makeUnavailable(
        { id: 'eng-bankable-yield', domain: 'renewable-energy', label: 'Bankable P50 / P90 Solar or Wind Yield', variable: 'generationMwh', unit: 'MWh/yr', sourceKey: 'scada-yield' },
        'Operator SCADA / Solargis / DTU',
        'No connector',
        'Site-level irradiance measurements, turbine power curves, and historical SCADA generation records are not connected.'
      ),
  },

  // ── CLIMATE INTELLIGENCE ──────────────────────────────────────────────────
  {
    id: 'cli-obs-temp',
    domain: 'climate-intelligence',
    label: 'Mean Observed Daily Max Temperature',
    variable: 'tempMaxC',
    unit: '°C',
    sourceKey: 'open-meteo-forecast',
    evaluate: (ctx) => {
      const val = ctx.observations.historicalStats.meanTempMaxC;
      if (val === null) {
        return makeUnavailable(
          { id: 'cli-obs-temp', domain: 'climate-intelligence', label: 'Mean Observed Daily Max Temperature', variable: 'tempMaxC', unit: '°C', sourceKey: 'open-meteo-forecast' },
          'Open-Meteo Weather API',
          'Point grid',
          'No non-null observed daily maximum temperatures stored.'
        );
      }
      return {
        id: 'cli-obs-temp',
        domain: 'climate-intelligence',
        label: 'Mean Observed Daily Max Temperature',
        variable: 'tempMaxC',
        unit: '°C',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 1, '°C'),
        source: 'Open-Meteo Daily Archive',
        sourceKey: 'open-meteo-forecast',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: `${ctx.observations.observedWindowDays} observed days`,
      };
    },
  },
  {
    id: 'cli-era5-point',
    domain: 'climate-intelligence',
    label: 'ERA5-Land 12-Month Point Reanalysis',
    variable: 't2mMeanC',
    unit: '°C / mm',
    sourceKey: 'destine-era5-point',
    evaluate: (ctx) => {
      const era5 = sourceByKey(ctx, 'destine-era5-point');
      if (!era5 || era5.status === 'unavailable' || era5.status === 'restricted') {
        return makeUnavailable(
          { id: 'cli-era5-point', domain: 'climate-intelligence', label: 'ERA5-Land 12-Month Point Reanalysis', variable: 't2mMeanC', unit: '°C / mm', sourceKey: 'destine-era5-point' },
          'ECMWF ERA5-Land',
          'Global 0.1° point',
          era5?.reason ?? 'ERA5-Land point reanalysis connector is currently unavailable.'
        );
      }
      return {
        id: 'cli-era5-point',
        domain: 'climate-intelligence',
        label: 'ERA5-Land 12-Month Point Reanalysis',
        variable: 't2mMeanC',
        unit: '°C / mm',
        classification: 'observed',
        status: 'available',
        value: 'On-demand',
        formattedValue: 'Available (on-demand)',
        source: 'ECMWF ERA5-Land (/api/destine/climate)',
        sourceKey: 'destine-era5-point',
        timestamp: era5.temporalAvailability.lastSyncAt,
        coverageLabel: 'Global 0.1° point cell',
      };
    },
  },
  {
    id: 'cli-era5-grid',
    domain: 'climate-intelligence',
    label: 'Botswana 0.5° Reanalysis Grid Overlay',
    variable: 'gridTempAnomalyC',
    unit: '°C',
    sourceKey: 'destine-era5-grid',
    evaluate: (ctx) => {
      const grid = sourceByKey(ctx, 'destine-era5-grid');
      if (!grid || grid.spatialIntersection.status === 'outside-coverage') {
        return makeUnavailable(
          { id: 'cli-era5-grid', domain: 'climate-intelligence', label: 'Botswana 0.5° Reanalysis Grid Overlay', variable: 'gridTempAnomalyC', unit: '°C', sourceKey: 'destine-era5-grid' },
          'ECMWF ERA5-Land Grid',
          'Botswana-only (238 cells)',
          grid?.reason ?? 'Regional site is outside the Botswana-only 0.5° climate grid overlay.'
        );
      }
      if (grid.status === 'unavailable' || grid.status === 'restricted') {
        return makeUnavailable(
          { id: 'cli-era5-grid', domain: 'climate-intelligence', label: 'Botswana 0.5° Reanalysis Grid Overlay', variable: 'gridTempAnomalyC', unit: '°C', sourceKey: 'destine-era5-grid' },
          'ECMWF ERA5-Land Grid',
          'Botswana-only',
          grid.reason
        );
      }
      return {
        id: 'cli-era5-grid',
        domain: 'climate-intelligence',
        label: 'Botswana 0.5° Reanalysis Grid Overlay',
        variable: 'gridTempAnomalyC',
        unit: '°C',
        classification: 'observed',
        status: 'available',
        value: 'On-demand',
        formattedValue: 'Covered (238-cell grid)',
        source: 'ECMWF ERA5-Land (/api/destine/grid)',
        sourceKey: 'destine-era5-grid',
        timestamp: grid.temporalAvailability.lastSyncAt,
        coverageLabel: 'Botswana 0.5° overlay',
      };
    },
  },
  {
    id: 'cli-cmip6',
    domain: 'climate-intelligence',
    label: 'CMIP6 Multi-Model SSP Projections',
    variable: 'projectedTempDeltaC',
    unit: '°C',
    sourceKey: 'destine-cmip6',
    evaluate: (ctx) => {
      const cmip = sourceByKey(ctx, 'destine-cmip6');
      if (!cmip || cmip.status === 'unavailable' || cmip.status === 'restricted') {
        return makeUnavailable(
          { id: 'cli-cmip6', domain: 'climate-intelligence', label: 'CMIP6 Multi-Model SSP Projections', variable: 'projectedTempDeltaC', unit: '°C', sourceKey: 'destine-cmip6' },
          'WCRP CMIP6',
          'Global coarse grid',
          cmip?.reason ?? 'CMIP6 projection service is unavailable.'
        );
      }
      return {
        id: 'cli-cmip6',
        domain: 'climate-intelligence',
        label: 'CMIP6 Multi-Model SSP Projections',
        variable: 'projectedTempDeltaC',
        unit: '°C',
        classification: 'projected',
        status: 'available',
        value: 'On-demand',
        formattedValue: 'SSP1-2.6 → SSP5-8.5',
        source: 'CMIP6 (/api/destine/cmip6/extract)',
        sourceKey: 'destine-cmip6',
        timestamp: cmip.temporalAvailability.lastSyncAt,
        coverageLabel: 'Coarse GCM (~78–185 km)',
        caveat: 'Native global climate model resolution; not statistically downscaled to site microclimate.',
      };
    },
  },
  {
    id: 'cli-sim-peak',
    domain: 'climate-intelligence',
    label: 'Latest Asset Scenario Peak Composite Risk',
    variable: 'compositeRisk',
    unit: '/100',
    sourceKey: 'simulation-engine',
    evaluate: (ctx) => {
      const match = latestAssetSimPoint(ctx);
      if (!match) {
        return makeUnavailable(
          { id: 'cli-sim-peak', domain: 'climate-intelligence', label: 'Latest Asset Scenario Peak Composite Risk', variable: 'compositeRisk', unit: '/100', sourceKey: 'simulation-engine' },
          'GCDTP Simulation Engine',
          'Asset scenario',
          'No persisted stress-test simulation has been executed for this asset yet.'
        );
      }
      return {
        id: 'cli-sim-peak',
        domain: 'climate-intelligence',
        label: 'Latest Asset Scenario Peak Composite Risk',
        variable: 'compositeRisk',
        unit: '/100',
        classification: 'simulated',
        status: 'available',
        value: match.peak.compositeRisk,
        formattedValue: `${match.peak.compositeRisk}/100 (${match.peak.riskLevel})`,
        source: `Simulation "${match.run.name}"`,
        sourceKey: 'simulation-engine',
        timestamp: match.run.createdAt.slice(0, 10),
        coverageLabel: `Peak on day ${match.peak.day} (${match.peak.date})`,
        caveat: 'Synthetic scenario stress test computed by the existing water-balance risk engine.',
      };
    },
  },

  // ── WATER RESOURCES ───────────────────────────────────────────────────────
  {
    id: 'wat-water-store',
    domain: 'water-resources',
    label: 'Modelled Soil / Storage Water Balance',
    variable: 'waterStoreMm',
    unit: 'mm',
    sourceKey: 'polygon-risk',
    evaluate: (ctx) => {
      const sc = ctx.latestScore;
      if (!sc) {
        return makeUnavailable(
          { id: 'wat-water-store', domain: 'water-resources', label: 'Modelled Soil / Storage Water Balance', variable: 'waterStoreMm', unit: 'mm', sourceKey: 'polygon-risk' },
          'GCDTP Water-Balance Engine',
          'Asset score missing',
          'No water-balance storage value computed for this asset yet.'
        );
      }
      return {
        id: 'wat-water-store',
        domain: 'water-resources',
        label: 'Modelled Soil / Storage Water Balance',
        variable: 'waterStoreMm',
        unit: 'mm',
        classification: sc.isForecast ? 'forecast' : 'observed',
        status: 'available',
        value: sc.waterStoreMm,
        formattedValue: fmtNum(sc.waterStoreMm, 1, 'mm'),
        source: 'GCDTP Water-Balance Engine',
        sourceKey: 'polygon-risk',
        timestamp: sc.date,
        coverageLabel: `Capacity ${ctx.asset.soilCapacityMm} mm`,
      };
    },
  },
  {
    id: 'wat-discharge',
    domain: 'water-resources',
    label: 'Peak River Discharge (GloFAS)',
    variable: 'riverDischargeM3s',
    unit: 'm³/s',
    sourceKey: 'open-meteo-flood',
    evaluate: (ctx) => {
      const flood = sourceByKey(ctx, 'open-meteo-flood');
      const val = ctx.observations.historicalStats.peakDischargeM3s;
      if (!flood || flood.spatialIntersection.status === 'outside-coverage') {
        return makeUnavailable(
          { id: 'wat-discharge', domain: 'water-resources', label: 'Peak River Discharge (GloFAS)', variable: 'riverDischargeM3s', unit: 'm³/s', sourceKey: 'open-meteo-flood' },
          'Copernicus GloFAS',
          'Non-hydro asset',
          flood?.reason ?? 'Asset is not mapped to a GloFAS monitored river corridor.'
        );
      }
      if (val === null) {
        return makeUnavailable(
          { id: 'wat-discharge', domain: 'water-resources', label: 'Peak River Discharge (GloFAS)', variable: 'riverDischargeM3s', unit: 'm³/s', sourceKey: 'open-meteo-flood' },
          'Copernicus GloFAS',
          'Hydro-eligible cell',
          'No non-null river discharge readings stored for this asset yet.'
        );
      }
      return {
        id: 'wat-discharge',
        domain: 'water-resources',
        label: 'Peak River Discharge (GloFAS)',
        variable: 'riverDischargeM3s',
        unit: 'm³/s',
        classification: 'observed',
        status: 'available',
        value: val,
        formattedValue: fmtNum(val, 2, 'm³/s'),
        source: 'Open-Meteo GloFAS Flood API',
        sourceKey: 'open-meteo-flood',
        timestamp: ctx.observations.latestObservedDate,
        coverageLabel: 'Snapped river cell',
      };
    },
  },
  {
    id: 'wat-wofs',
    domain: 'water-resources',
    label: 'Reservoir Surface Water Extent (WOfS)',
    variable: 'surfaceWaterExtentPct',
    unit: '%',
    sourceKey: 'dea-waterbodies',
    evaluate: (ctx) => {
      const wofs = sourceByKey(ctx, 'dea-waterbodies');
      if (!wofs || wofs.spatialIntersection.status === 'outside-coverage') {
        return makeUnavailable(
          { id: 'wat-wofs', domain: 'water-resources', label: 'Reservoir Surface Water Extent (WOfS)', variable: 'surfaceWaterExtentPct', unit: '%', sourceKey: 'dea-waterbodies' },
          'DE Africa Waterbodies / WOfS',
          'Gaborone Dam only',
          wofs?.reason ?? 'WOfS surface-water extent service is currently wired only for Gaborone Dam / Notwane (WAT-002).'
        );
      }
      if (wofs.status === 'unavailable' || wofs.status === 'restricted') {
        return makeUnavailable(
          { id: 'wat-wofs', domain: 'water-resources', label: 'Reservoir Surface Water Extent (WOfS)', variable: 'surfaceWaterExtentPct', unit: '%', sourceKey: 'dea-waterbodies' },
          'DE Africa Waterbodies / WOfS',
          'WAT-002 AOI',
          wofs.reason
        );
      }
      return {
        id: 'wat-wofs',
        domain: 'water-resources',
        label: 'Reservoir Surface Water Extent (WOfS)',
        variable: 'surfaceWaterExtentPct',
        unit: '%',
        classification: 'observed',
        status: 'available',
        value: ctx.link?.latestWofsSceneId ?? 'On-demand',
        formattedValue: ctx.link?.latestWofsSceneId ? 'Scene linked' : 'Eligible (on-demand)',
        source: 'DE Africa WOfS / Waterbodies',
        sourceKey: 'dea-waterbodies',
        timestamp: wofs.temporalAvailability.lastSyncAt,
        coverageLabel: 'Verified reservoir AOI',
      };
    },
  },
  {
    id: 'wat-catchment-link',
    domain: 'water-resources',
    label: 'HydroBASINS Catchment Linkage',
    variable: 'catchmentId',
    unit: 'id',
    sourceKey: 'polygon-risk',
    evaluate: (ctx) => {
      const cid = ctx.link?.catchmentId;
      if (!cid) {
        return makeUnavailable(
          { id: 'wat-catchment-link', domain: 'water-resources', label: 'HydroBASINS Catchment Linkage', variable: 'catchmentId', unit: 'id', sourceKey: 'polygon-risk' },
          'HydroSHEDS HydroBASINS L7',
          'Botswana polygons',
          'Asset does not intersect a stored Botswana HydroBASINS Level 7 catchment polygon.'
        );
      }
      return {
        id: 'wat-catchment-link',
        domain: 'water-resources',
        label: 'HydroBASINS Catchment Linkage',
        variable: 'catchmentId',
        unit: 'id',
        classification: 'observed',
        status: 'available',
        value: cid,
        formattedValue: cid,
        source: 'HydroSHEDS HydroBASINS L7',
        sourceKey: 'polygon-risk',
        timestamp: ctx.link?.updatedAt?.slice(0, 10) ?? null,
        coverageLabel: 'Verified polygon join',
      };
    },
  },
  {
    id: 'wat-groundwater',
    domain: 'water-resources',
    label: 'Site Borehole / Groundwater Piezometry',
    variable: 'groundwaterDepthM',
    unit: 'm bgl',
    sourceKey: 'groundwater-telemetry',
    evaluate: () =>
      makeUnavailable(
        { id: 'wat-groundwater', domain: 'water-resources', label: 'Site Borehole / Groundwater Piezometry', variable: 'groundwaterDepthM', unit: 'm bgl', sourceKey: 'groundwater-telemetry' },
        'National Hydrological Gauge Network',
        'No connector',
        'In-situ borehole depth loggers and verified national aquifer gauge telemetry are not connected.'
      ),
  },
];

export function resolveDefaultSectorDomain(asset: TwinAsset): SectorDomainId {
  const enriched = enrichTwinAsset(asset);
  const firstTag = enriched.sectorTags?.[0];
  if (firstTag === 'mining') return 'mining-infrastructure';
  if (firstTag === 'agriculture') return 'agriculture-food-security';
  if (firstTag === 'energy') return 'renewable-energy';
  if (firstTag === 'water') return 'water-resources';
  const s = enriched.sector.toLowerCase();
  if (s.includes('min') || s.includes('urban') || s.includes('transp')) return 'mining-infrastructure';
  if (s.includes('agri')) return 'agriculture-food-security';
  if (s.includes('energ') || s.includes('solar') || s.includes('wind')) return 'renewable-energy';
  if (s.includes('water') || s.includes('eco')) return 'water-resources';
  return 'climate-intelligence';
}

export function evaluateSectorIndicators(
  ctx: SectorIndicatorEvaluationContext
): Record<SectorDomainId, EvaluatedSectorIndicator[]> {
  const result: Record<SectorDomainId, EvaluatedSectorIndicator[]> = {
    'mining-infrastructure': [],
    'agriculture-food-security': [],
    'renewable-energy': [],
    'climate-intelligence': [],
    'water-resources': [],
  };
  for (const spec of SECTOR_INDICATOR_SPECS) {
    result[spec.domain].push(spec.evaluate(ctx));
  }
  return result;
}
