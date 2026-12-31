import { enrichTwinAsset, getAssetMetadata } from './assetMetadata.ts';
import { isValidAoiId } from '../services/assetCoverage.ts';
import type {
  AssetCoverageReport,
  AssetLinkRecord,
  AssetObservation,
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
  availabilityState: EvaluatedSectorIndicator['availabilityState'] = 'unavailable',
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
    availabilityState,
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

/**
 * Evaluates a backing coverage source entry and returns a typed unavailable indicator when
 * the source is outside coverage, restricted, or unavailable; returns null (with stale metadata)
 * when the indicator may proceed to evaluate actual values.
 */
function checkSourceGate(
  spec: Pick<IndicatorSpec, 'id' | 'domain' | 'label' | 'variable' | 'unit' | 'sourceKey'>,
  ctx: SectorIndicatorEvaluationContext,
  sourceLabel: string
): { blocked: EvaluatedSectorIndicator | null; isStale: boolean; staleCaveat?: string } {
  const src = sourceByKey(ctx, spec.sourceKey);
  if (!src) {
    return {
      blocked: makeUnavailable(
        spec,
        sourceLabel,
        'Source not evaluated',
        `Coverage entry "${spec.sourceKey}" is missing from asset evaluation.`,
        'unavailable'
      ),
      isStale: false,
    };
  }
  if (src.spatialIntersection.status === 'outside-coverage') {
    return {
      blocked: makeUnavailable(
        spec,
        sourceLabel,
        src.spatialIntersection.scope,
        src.reason,
        'outside-coverage'
      ),
      isStale: false,
    };
  }
  if (src.accessAndEntitlement.status === 'restricted' || src.status === 'restricted') {
    return {
      blocked: makeUnavailable(
        spec,
        sourceLabel,
        src.spatialIntersection.scope,
        src.reason,
        'restricted'
      ),
      isStale: false,
    };
  }
  if (src.status === 'unavailable') {
    return {
      blocked: makeUnavailable(
        spec,
        sourceLabel,
        src.spatialIntersection.scope,
        src.reason,
        'unavailable'
      ),
      isStale: false,
    };
  }
  const isStale = src.temporalAvailability.status === 'stale';
  return {
    blocked: null,
    isStale,
    staleCaveat: isStale
      ? 'Backing source sync is stale; displayed value reflects last stored record.'
      : undefined,
  };
}

function getObservedWindowSpan(points: AssetObservation[]): { start: string | null; end: string | null } {
  if (points.length === 0) return { start: null, end: null };
  const dates = points.map((p) => p.date).sort();
  return { start: dates[0], end: dates[dates.length - 1] };
}

function findPeakPoint<K extends keyof AssetObservation>(
  points: AssetObservation[],
  field: K
): { value: number; date: string } | null {
  let best: { value: number; date: string } | null = null;
  for (const pt of points) {
    const raw = pt[field];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      if (!best || raw > best.value) {
        best = { value: raw, date: pt.date };
      }
    }
  }
  return best;
}

function findLatestNonNullPoint<K extends keyof AssetObservation>(
  points: AssetObservation[],
  field: K
): { value: number; date: string } | null {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const raw = sorted[i][field];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return { value: raw, date: sorted[i].date };
    }
  }
  return null;
}

function coordCoverageLabel(asset: TwinAsset): string {
  if (asset.coordApprox) return 'Approximate centroid';
  const auth = asset.coordinateSourceAuthority ?? getAssetMetadata(asset.id).coordinateSourceAuthority;
  if (auth === 'authoritative') return 'Authoritative reference';
  if (auth === 'secondary') return 'Secondary reference (unverified)';
  return 'Unverified reference';
}

function combineCaveats(...parts: Array<string | undefined>): string | undefined {
  const filtered = parts.filter((p): p is string => Boolean(p && p.trim()));
  return filtered.length > 0 ? filtered.join(' ') : undefined;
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
      const spec = {
        id: 'min-heat-index',
        domain: 'mining-infrastructure' as const,
        label: 'Thermal & Equipment Heat Index',
        variable: 'heatIndex',
        unit: '/100',
        sourceKey: 'polygon-risk',
      };
      const gate = checkSourceGate(spec, ctx, 'GCDTP Risk Engine');
      if (gate.blocked) return gate.blocked;
      const sc = ctx.latestScore;
      if (!sc || !Number.isFinite(sc.heatIndex)) {
        return makeUnavailable(spec, 'GCDTP Risk Engine', 'Asset score missing', 'No computed heat risk index stored for this asset yet.');
      }
      return {
        ...spec,
        classification: sc.isForecast ? 'forecast' : 'derived',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: sc.heatIndex,
        formattedValue: `${sc.heatIndex}/100`,
        source: 'GCDTP Risk Engine (modeled from Open-Meteo Tmax)',
        timestamp: sc.date,
        coverageLabel: ctx.asset.sensitivityIsPlaceholder ? 'Modeled · placeholder sensitivity' : 'Modeled · calibrated',
        caveat: combineCaveats(
          ctx.asset.sensitivityIsPlaceholder
            ? `Threshold ${ctx.asset.heatThresholdC}°C is a default placeholder pending site calibration.`
            : undefined,
          gate.staleCaveat
        ),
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
      const spec = {
        id: 'min-flood-index',
        domain: 'mining-infrastructure' as const,
        label: 'Pit / Haul-Road Flood Index',
        variable: 'floodIndex',
        unit: '/100',
        sourceKey: 'polygon-risk',
      };
      const gate = checkSourceGate(spec, ctx, 'GCDTP Risk Engine');
      if (gate.blocked) return gate.blocked;
      const sc = ctx.latestScore;
      if (!sc || !Number.isFinite(sc.floodIndex)) {
        return makeUnavailable(spec, 'GCDTP Risk Engine', 'Asset score missing', 'No computed flood risk index stored for this asset yet.');
      }
      return {
        ...spec,
        classification: sc.isForecast ? 'forecast' : 'derived',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: sc.floodIndex,
        formattedValue: `${sc.floodIndex}/100`,
        source: 'GCDTP Risk Engine (modeled from Open-Meteo precip)',
        timestamp: sc.date,
        coverageLabel: `Threshold ${ctx.asset.floodThresholdMm} mm`,
        caveat: combineCaveats(
          'Derived water-balance proxy index; not a calibrated 2D hydraulic flood depth model.',
          gate.staleCaveat
        ),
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
      const spec = {
        id: 'min-wind-peak',
        domain: 'mining-infrastructure' as const,
        label: 'Observed Peak Daily Wind Gust',
        variable: 'windMaxKmh',
        unit: 'km/h',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const peak = findPeakPoint(ctx.observations.observedPoints, 'windMaxKmh');
      if (!peak) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null daily max wind values stored for this asset.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: Number(peak.value.toFixed(2)),
        formattedValue: fmtNum(peak.value, 1, 'km/h'),
        source: 'Open-Meteo Daily Archive',
        timestamp: peak.date,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: `Peak on ${peak.date} (${ctx.observations.observedWindowDays}d window)`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'min-boundary-status',
        domain: 'mining-infrastructure' as const,
        label: 'Site Polygon / AOI Verification',
        variable: 'aoiStatus',
        unit: 'status',
        sourceKey: 'pc-sentinel2',
      };
      const rawAoiStatus = ctx.link?.aoiStatus ?? 'pending';
      const validAoi = isValidAoiId(ctx.link?.aoiId);
      if (rawAoiStatus !== 'verified' || !validAoi) {
        const reason =
          rawAoiStatus === 'osm-unofficial'
            ? 'Only an unofficial OSM footprint is linked; no verified authoritative AOI polygon is active.'
            : rawAoiStatus === 'verified' && !validAoi
            ? 'AOI record references an unconfigured placeholder identifier and cannot be treated as verified.'
            : 'No verified AOI polygon boundary is linked for this asset yet.';
        return makeUnavailable(
          spec,
          'GCDTP Lineage Registry',
          coordCoverageLabel(ctx.asset),
          reason,
          'unavailable',
          ctx.link?.neededBoundarySource ?? undefined
        );
      }
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: 'available',
        value: 'verified',
        formattedValue: 'Verified AOI',
        source: 'GCDTP Lineage Registry',
        timestamp: ctx.link?.updatedAt?.slice(0, 10) ?? null,
        coverageLabel: coordCoverageLabel(ctx.asset),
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
      const spec = {
        id: 'agr-precip-total',
        domain: 'agriculture-food-security' as const,
        label: 'Cumulative Observed Rainfall',
        variable: 'precipMm',
        unit: 'mm',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const val = ctx.observations.historicalStats.totalPrecipMm;
      if (val === null) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null observed precipitation records stored for this asset.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: val,
        formattedValue: fmtNum(val, 1, 'mm'),
        source: 'Open-Meteo Daily Archive',
        timestamp: span.end,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: span.start && span.end
          ? `${ctx.observations.observedWindowDays}d (${span.start} to ${span.end})`
          : `${ctx.observations.observedWindowDays} observed days`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'agr-et0-mean',
        domain: 'agriculture-food-security' as const,
        label: 'Mean Reference Evapotranspiration (ET₀)',
        variable: 'et0Mm',
        unit: 'mm/day',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const val = ctx.observations.historicalStats.meanEt0Mm;
      if (val === null) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null FAO-56 ET₀ values stored for this asset.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'derived',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: val,
        formattedValue: fmtNum(val, 2, 'mm/day'),
        source: 'Open-Meteo Daily Archive (FAO-56 ET₀)',
        timestamp: span.end,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: span.start && span.end
          ? `${ctx.observations.observedWindowDays}d (${span.start} to ${span.end})`
          : `${ctx.observations.observedWindowDays} observed days`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'agr-drought-index',
        domain: 'agriculture-food-security' as const,
        label: 'Agricultural Drought Risk Index',
        variable: 'droughtIndex',
        unit: '/100',
        sourceKey: 'polygon-risk',
      };
      const gate = checkSourceGate(spec, ctx, 'GCDTP Water-Balance Engine');
      if (gate.blocked) return gate.blocked;
      const sc = ctx.latestScore;
      if (!sc || !Number.isFinite(sc.droughtIndex)) {
        return makeUnavailable(spec, 'GCDTP Water-Balance Engine', 'Asset score missing', 'No drought index score computed for this asset yet.');
      }
      return {
        ...spec,
        classification: sc.isForecast ? 'forecast' : 'derived',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: sc.droughtIndex,
        formattedValue: `${sc.droughtIndex}/100`,
        source: 'GCDTP Water-Balance Engine (modeled)',
        timestamp: sc.date,
        coverageLabel: `Soil capacity ${ctx.asset.soilCapacityMm} mm`,
        caveat: gate.staleCaveat,
      };
    },
  },
  {
    id: 'agr-chirps-mask',
    domain: 'agriculture-food-security',
    label: 'CHIRPS Botswana Rainfall',
    variable: 'chirpsPrecipMm',
    unit: 'mm',
    sourceKey: 'chirps-prelim',
    evaluate: (ctx) => {
      const spec = {
        id: 'agr-chirps-mask',
        domain: 'agriculture-food-security' as const,
        label: 'CHIRPS Botswana Rainfall',
        variable: 'chirpsPrecipMm',
        unit: 'mm',
        sourceKey: 'chirps-prelim',
      };
      const gate = checkSourceGate(spec, ctx, 'CHC CHIRPS v2/v3');
      if (gate.blocked) return gate.blocked;
      return makeUnavailable(
        spec,
        'CHC CHIRPS v2/v3 (/api/chirps/rainfall)',
        'Botswana ADM0 masked grid',
        'No cached asset-level CHIRPS rainfall total stored yet. Query CHIRPS analytics directly for verified numeric observations.',
        'unavailable'
      );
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
      const spec = {
        id: 'eng-temp-peak',
        domain: 'renewable-energy' as const,
        label: 'Peak Ambient Temperature (PV Derating Proxy)',
        variable: 'tempMaxC',
        unit: '°C',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const peak = findPeakPoint(ctx.observations.observedPoints, 'tempMaxC');
      if (!peak) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null daily maximum temperatures stored for this asset.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: Number(peak.value.toFixed(2)),
        formattedValue: fmtNum(peak.value, 1, '°C'),
        source: 'Open-Meteo Daily Archive',
        timestamp: peak.date,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: `Peak on ${peak.date} (${ctx.observations.observedWindowDays}d window)`,
        caveat: combineCaveats(
          'Ambient air temperature proxy; does not replace measured PV module cell temperature.',
          gate.staleCaveat
        ),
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
      const spec = {
        id: 'eng-wind-point',
        domain: 'renewable-energy' as const,
        label: 'Point-Level Daily Max Wind Speed (10 m)',
        variable: 'windMaxKmh',
        unit: 'km/h',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const latest = findLatestNonNullPoint(ctx.observations.observedPoints, 'windMaxKmh');
      if (!latest) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null 10 m wind speed observations available for this asset.');
      }
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: Number(latest.value.toFixed(2)),
        formattedValue: fmtNum(latest.value, 1, 'km/h'),
        source: 'Open-Meteo Daily Archive (10 m wind)',
        timestamp: latest.date,
        coverageLabel: `Latest reading (${latest.date}, 10 m height)`,
        caveat: combineCaveats(
          'Surface 10 m point reading; turbine hub-height wind profiles (80–120 m) require met-mast or reanalysis hub-height data.',
          gate.staleCaveat
        ),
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
      const spec = {
        id: 'eng-forecast-heat',
        domain: 'renewable-energy' as const,
        label: 'Forecast Max Ambient Temperature',
        variable: 'tempMaxC',
        unit: '°C',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Forecast');
      if (gate.blocked) return gate.blocked;
      const fc = ctx.observations.latestForecast;
      if (!fc || fc.tempMaxC === null) {
        return makeUnavailable(spec, 'Open-Meteo Forecast', 'Point grid', 'No forecast temperature values stored for this asset.');
      }
      return {
        ...spec,
        classification: 'forecast',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: fc.tempMaxC,
        formattedValue: fmtNum(fc.tempMaxC, 1, '°C'),
        source: 'Open-Meteo Forecast',
        timestamp: fc.date,
        coverageLabel: `${ctx.observations.forecastWindowDays}d forecast horizon`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'cli-obs-temp',
        domain: 'climate-intelligence' as const,
        label: 'Mean Observed Daily Max Temperature',
        variable: 'tempMaxC',
        unit: '°C',
        sourceKey: 'open-meteo-forecast',
      };
      const gate = checkSourceGate(spec, ctx, 'Open-Meteo Weather API');
      if (gate.blocked) return gate.blocked;
      const val = ctx.observations.historicalStats.meanTempMaxC;
      if (val === null) {
        return makeUnavailable(spec, 'Open-Meteo Weather API', 'Point grid', 'No non-null observed daily maximum temperatures stored.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: val,
        formattedValue: fmtNum(val, 1, '°C'),
        source: 'Open-Meteo Daily Archive',
        timestamp: span.end,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: span.start && span.end
          ? `${ctx.observations.observedWindowDays}d (${span.start} to ${span.end})`
          : `${ctx.observations.observedWindowDays} observed days`,
        caveat: gate.staleCaveat,
      };
    },
  },
  {
    id: 'cli-era5-point',
    domain: 'climate-intelligence',
    label: 'ERA5-Land 12-Month Point Reanalysis',
    variable: 't2mMeanC',
    unit: '°C',
    sourceKey: 'destine-era5-point',
    evaluate: (ctx) => {
      const spec = {
        id: 'cli-era5-point',
        domain: 'climate-intelligence' as const,
        label: 'ERA5-Land 12-Month Point Reanalysis',
        variable: 't2mMeanC',
        unit: '°C',
        sourceKey: 'destine-era5-point',
      };
      const gate = checkSourceGate(spec, ctx, 'ECMWF ERA5-Land');
      if (gate.blocked) return gate.blocked;
      return makeUnavailable(
        spec,
        'ECMWF ERA5-Land (/api/destine/climate)',
        'Global 0.1° point cell',
        'No cached asset-level ERA5-Land temperature value stored yet. Run point extraction to retrieve numeric measurements.',
        'unavailable'
      );
    },
  },
  {
    id: 'cli-era5-grid',
    domain: 'climate-intelligence',
    label: 'Botswana 0.5° Reanalysis Grid Anomaly',
    variable: 'gridTempAnomalyC',
    unit: '°C',
    sourceKey: 'destine-era5-grid',
    evaluate: (ctx) => {
      const spec = {
        id: 'cli-era5-grid',
        domain: 'climate-intelligence' as const,
        label: 'Botswana 0.5° Reanalysis Grid Anomaly',
        variable: 'gridTempAnomalyC',
        unit: '°C',
        sourceKey: 'destine-era5-grid',
      };
      const gate = checkSourceGate(spec, ctx, 'ECMWF ERA5-Land Grid');
      if (gate.blocked) return gate.blocked;
      return makeUnavailable(
        spec,
        'ECMWF ERA5-Land (/api/destine/grid)',
        'Botswana 0.5° overlay',
        'No cached grid cell temperature anomaly stored for this asset yet.',
        'unavailable'
      );
    },
  },
  {
    id: 'cli-cmip6',
    domain: 'climate-intelligence',
    label: 'CMIP6 Multi-Model SSP Projection Delta',
    variable: 'projectedTempDeltaC',
    unit: '°C',
    sourceKey: 'destine-cmip6',
    evaluate: (ctx) => {
      const spec = {
        id: 'cli-cmip6',
        domain: 'climate-intelligence' as const,
        label: 'CMIP6 Multi-Model SSP Projection Delta',
        variable: 'projectedTempDeltaC',
        unit: '°C',
        sourceKey: 'destine-cmip6',
      };
      const gate = checkSourceGate(spec, ctx, 'WCRP CMIP6');
      if (gate.blocked) return gate.blocked;
      return makeUnavailable(
        spec,
        'CMIP6 (/api/destine/cmip6/extract)',
        'Coarse GCM (~78–185 km)',
        'No cached asset-level CMIP6 temperature delta extracted yet. Run projection extraction to retrieve numeric deltas.',
        'unavailable',
        'Native global climate model resolution; not statistically downscaled to site microclimate.'
      );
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
        availabilityState: 'available',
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
      const spec = {
        id: 'wat-water-store',
        domain: 'water-resources' as const,
        label: 'Modelled Soil / Storage Water Balance',
        variable: 'waterStoreMm',
        unit: 'mm',
        sourceKey: 'polygon-risk',
      };
      const gate = checkSourceGate(spec, ctx, 'GCDTP Water-Balance Engine');
      if (gate.blocked) return gate.blocked;
      const sc = ctx.latestScore;
      if (!sc || !Number.isFinite(sc.waterStoreMm)) {
        return makeUnavailable(spec, 'GCDTP Water-Balance Engine', 'Asset score missing', 'No water-balance storage value computed for this asset yet.');
      }
      return {
        ...spec,
        classification: sc.isForecast ? 'forecast' : 'derived',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: sc.waterStoreMm,
        formattedValue: fmtNum(sc.waterStoreMm, 1, 'mm'),
        source: 'GCDTP Water-Balance Engine (modeled)',
        timestamp: sc.date,
        coverageLabel: `Capacity ${ctx.asset.soilCapacityMm} mm`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'wat-discharge',
        domain: 'water-resources' as const,
        label: 'Peak River Discharge (GloFAS)',
        variable: 'riverDischargeM3s',
        unit: 'm³/s',
        sourceKey: 'open-meteo-flood',
      };
      const gate = checkSourceGate(spec, ctx, 'Copernicus GloFAS');
      if (gate.blocked) return gate.blocked;
      const peak = findPeakPoint(ctx.observations.observedPoints, 'riverDischargeM3s');
      if (!peak) {
        return makeUnavailable(spec, 'Copernicus GloFAS', 'Hydro-eligible cell', 'No non-null river discharge readings stored for this asset yet.');
      }
      const span = getObservedWindowSpan(ctx.observations.observedPoints);
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: Number(peak.value.toFixed(2)),
        formattedValue: fmtNum(peak.value, 2, 'm³/s'),
        source: 'Open-Meteo GloFAS Flood API',
        timestamp: peak.date,
        windowStart: span.start,
        windowEnd: span.end,
        coverageLabel: `Peak on ${peak.date} (snapped river cell)`,
        caveat: gate.staleCaveat,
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
      const spec = {
        id: 'wat-wofs',
        domain: 'water-resources' as const,
        label: 'Reservoir Surface Water Extent (WOfS)',
        variable: 'surfaceWaterExtentPct',
        unit: '%',
        sourceKey: 'dea-waterbodies',
      };
      const gate = checkSourceGate(spec, ctx, 'DE Africa Waterbodies / WOfS');
      if (gate.blocked) return gate.blocked;
      return makeUnavailable(
        spec,
        'DE Africa WOfS / Waterbodies',
        ctx.link?.latestWofsSceneId ? `Scene ${ctx.link.latestWofsSceneId} linked` : 'WAT-002 AOI',
        'No numeric surface-water extent percentage (%) is persisted yet; only scene metadata is cataloged.',
        'unavailable'
      );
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
      const spec = {
        id: 'wat-catchment-link',
        domain: 'water-resources' as const,
        label: 'HydroBASINS Catchment Linkage',
        variable: 'catchmentId',
        unit: 'id',
        sourceKey: 'polygon-risk',
      };
      const gate = checkSourceGate(spec, ctx, 'HydroSHEDS HydroBASINS L7');
      if (gate.blocked) return gate.blocked;
      const cid = ctx.link?.catchmentId;
      if (!cid) {
        return makeUnavailable(spec, 'HydroSHEDS HydroBASINS L7', 'Botswana polygons', 'Asset does not intersect a stored Botswana HydroBASINS Level 7 catchment polygon.');
      }
      return {
        ...spec,
        classification: 'observed',
        status: 'available',
        availabilityState: gate.isStale ? 'stale' : 'available',
        value: cid,
        formattedValue: cid,
        source: 'HydroSHEDS HydroBASINS L7',
        timestamp: ctx.link?.updatedAt?.slice(0, 10) ?? null,
        coverageLabel: 'Polygon join',
        caveat: gate.staleCaveat,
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
