import {
  enrichTwinAsset,
  getAssetMetadata,
  isRegionalAsset,
} from '../data/assetMetadata.ts';
import type {
  AccessEntitlementStatus,
  AssetCoverageReport,
  AssetFootprintRecord,
  AssetLinkRecord,
  AssetObservation,
  AssetRiskScore,
  AssetSourceCoverageEntry,
  CoverageOverallStatus,
  DataClassification,
  DataSourceRecord,
  DataSourceStatus,
  EoSceneRecord,
  QualityProvenanceStatus,
  SpatialIntersectionStatus,
  TemporalAvailabilityStatus,
  TwinAsset,
  VariableAvailabilityStatus,
} from '../types/gcdtp.ts';

export interface EvaluateAssetCoverageInput {
  asset: TwinAsset;
  link: AssetLinkRecord | null;
  footprint: AssetFootprintRecord | null;
  sources: DataSourceRecord[];
  observations: AssetObservation[];
  riskScores: AssetRiskScore[];
  eoScenes?: EoSceneRecord[];
  destinePolicy?: {
    policyEnabled: boolean;
    buckets?: Record<string, { category: string; max: number; windowSec: number }>;
  };
  destineCollections?: Array<{
    collectionId: string;
    entitlement: 'unlocked' | 'locked' | 'unknown';
    reason?: string;
    itemCount?: number;
  }>;
  authenticated?: boolean;
  productionMode?: boolean;
  role?: 'viewer' | 'operator' | 'admin';
  evaluatedAt?: string;
}

const HYDRO_ELIGIBLE_FALLBACK = new Set([
  'WAT-002',
  'WAT-004',
  'ECO-008',
  'ECO-009',
  'TRN-010',
  'AGR-001',
  'AGR-002',
  'REG-NAM-001',
]);

/** Returns true only when an AOI ID is non-empty and not an `unconfigured-*` placeholder. */
export function isValidAoiId(aoiId: string | null | undefined): aoiId is string {
  if (typeof aoiId !== 'string') return false;
  const trimmed = aoiId.trim();
  if (!trimmed) return false;
  return !trimmed.toLowerCase().startsWith('unconfigured-');
}

function countNonNull(rows: AssetObservation[], field: keyof AssetObservation): number {
  let count = 0;
  for (const row of rows) {
    const val = row[field];
    if (typeof val === 'number' && Number.isFinite(val)) {
      count += 1;
    }
  }
  return count;
}

function getDateSpan(dates: string[]): { minDate: string | null; maxDate: string | null } {
  if (dates.length === 0) return { minDate: null, maxDate: null };
  const sorted = [...dates].sort();
  return { minDate: sorted[0], maxDate: sorted[sorted.length - 1] };
}

function evaluateAccessStatus(args: {
  source: DataSourceRecord | undefined;
  inSpatialCoverage: boolean;
  requiresConfiguredKey?: boolean;
  policyEnabled: boolean;
  policyCategory?: string | null;
  bucketKey?: string | null;
  buckets?: Record<string, { category: string; max: number; windowSec: number }>;
  collectionId?: string | null;
  collectionEntry?: {
    collectionId: string;
    entitlement: 'unlocked' | 'locked' | 'unknown';
    reason?: string;
  };
  authenticated: boolean;
  productionMode: boolean;
}): {
  status: AccessEntitlementStatus;
  sourceStatus: DataSourceStatus | 'not-registered';
  collectionEntitlement: 'unlocked' | 'locked' | 'unknown' | null;
  detail: string;
} {
  const {
    source,
    inSpatialCoverage,
    requiresConfiguredKey = false,
    policyEnabled,
    policyCategory,
    bucketKey,
    buckets,
    collectionId,
    collectionEntry,
    authenticated,
    productionMode,
  } = args;

  const colEnt = collectionEntry?.entitlement ?? null;

  if (!inSpatialCoverage) {
    return {
      status: 'unavailable',
      sourceStatus: source?.status ?? 'not-registered',
      collectionEntitlement: colEnt,
      detail: 'Asset lies outside this source’s verified geographic extent.',
    };
  }
  if (!source) {
    return {
      status: 'unavailable',
      sourceStatus: 'not-registered',
      collectionEntitlement: colEnt,
      detail: 'Source record is not registered in the active platform catalog.',
    };
  }
  if (source.status === 'error' || source.status === 'failed') {
    return {
      status: 'upstream-error',
      sourceStatus: source.status,
      collectionEntitlement: colEnt,
      detail: source.lastError
        ? `Upstream error: ${source.lastError}`
        : 'Upstream connector reported an error on its last sync.',
    };
  }
  if (source.status === 'unavailable') {
    return {
      status: 'unavailable',
      sourceStatus: source.status,
      collectionEntitlement: colEnt,
      detail: source.lastError || 'Source is currently unavailable from upstream.',
    };
  }
  if (source.status === 'planned') {
    return {
      status: 'unconfigured',
      sourceStatus: source.status,
      collectionEntitlement: colEnt,
      detail: 'Source is planned and not yet activated for live retrieval.',
    };
  }

  // Enforce DestinE policy bucket limits & authentication requirements when applicable
  if (policyEnabled && bucketKey) {
    const bucketPolicy = buckets ? buckets[bucketKey] : undefined;
    if (buckets && (!bucketPolicy || bucketPolicy.max <= 0)) {
      return {
        status: 'restricted',
        sourceStatus: source.status,
        collectionEntitlement: colEnt,
        detail: `DestinE entitlement bucket "${bucketKey}" is not enabled for this environment.`,
      };
    }
    const effectiveCategory = bucketPolicy?.category ?? policyCategory;
    if (effectiveCategory === 'extraction' && productionMode && !authenticated) {
      return {
        status: 'restricted',
        sourceStatus: source.status,
        collectionEntitlement: colEnt,
        detail: `DestinE extraction bucket "${bucketKey}" requires an authenticated identity in production.`,
      };
    }
  }

  // Enforce per-collection DestinE entitlement when status snapshot is available
  if (collectionId && collectionEntry) {
    if (collectionEntry.entitlement === 'locked') {
      return {
        status: 'restricted',
        sourceStatus: source.status,
        collectionEntitlement: 'locked',
        detail:
          collectionEntry.reason ||
          `DestinE collection "${collectionId}" is locked under current account entitlements.`,
      };
    }
    if (collectionEntry.entitlement === 'unknown') {
      return {
        status: 'restricted',
        sourceStatus: source.status,
        collectionEntitlement: 'unknown',
        detail:
          collectionEntry.reason ||
          `Entitlement for DestinE collection "${collectionId}" could not be verified.`,
      };
    }
  }

  // Require configured API key / live auth for key-gated connectors (e.g., FIRMS)
  if (
    requiresConfiguredKey &&
    (source.status === 'stale' ||
      source.status === 'synthetic' ||
      !['live', 'authenticated', 'cached', 'on-demand', 'mixed', 'configured'].includes(
        source.status
      ))
  ) {
    if (source.status === 'stale') {
      return {
        status: 'granted',
        sourceStatus: source.status,
        collectionEntitlement: colEnt,
        detail: 'Key-gated source is accessible, but its last upstream sync is stale.',
      };
    }
    return {
      status: 'restricted',
      sourceStatus: source.status,
      collectionEntitlement: colEnt,
      detail: source.lastError || 'Credentials or entitlement are required to query this source.',
    };
  }

  if (source.status === 'stale') {
    return {
      status: 'granted',
      sourceStatus: source.status,
      collectionEntitlement: colEnt,
      detail: 'Accessible, but cached upstream sync is marked stale.',
    };
  }
  return {
    status: 'granted',
    sourceStatus: source.status,
    collectionEntitlement: colEnt,
    detail: `Accessible under current platform configuration (status: ${source.status}).`,
  };
}

function qualityStatusForAsset(
  asset: TwinAsset,
  aoiStatus: AssetSourceCoverageEntry['qualityAndProvenance']['aoiStatus'],
  isProvisional: boolean
): QualityProvenanceStatus {
  if (isProvisional) return 'provisional';
  if (asset.coordApprox || aoiStatus === 'osm-unofficial') return 'approximate';
  if (aoiStatus === 'verified' && asset.coordinateSourceAuthority === 'authoritative') {
    return 'verified';
  }
  if (asset.coordinateSourceAuthority === 'secondary') return 'approximate';
  if (aoiStatus === 'pending') return 'approximate';
  return 'unverified';
}

function deriveOverallStatus(args: {
  spatial: SpatialIntersectionStatus;
  temporal: TemporalAvailabilityStatus;
  variable: VariableAvailabilityStatus;
  access: AccessEntitlementStatus;
}): CoverageOverallStatus {
  if (args.access === 'restricted') return 'restricted';
  if (args.spatial === 'outside-coverage') return 'unavailable';
  if (
    args.access === 'upstream-error' ||
    args.access === 'unavailable' ||
    args.access === 'unconfigured'
  ) {
    return 'unavailable';
  }
  // Never infer coverage when no actual asset-level evidence (variables or timestamps) exists.
  if (args.variable === 'none' || args.temporal === 'none') {
    return 'unavailable';
  }
  if (
    args.spatial === 'point-only' ||
    args.spatial === 'pending-boundary' ||
    args.temporal === 'stale' ||
    args.temporal === 'historical-only' ||
    args.temporal === 'forecast-only' ||
    args.variable === 'partial'
  ) {
    return 'partial';
  }
  return 'available';
}

function isSourceFresh(lastSyncAt: string | null | undefined, maxAgeHours = 72): boolean {
  if (!lastSyncAt) return false;
  const parsed = Date.parse(lastSyncAt);
  if (!Number.isFinite(parsed)) return false;
  return Date.now() - parsed <= maxAgeHours * 3600 * 1000;
}

/**
 * Evaluates verified asset-level data coverage across all 5 dimensions:
 * 1. spatialIntersection
 * 2. temporalAvailability
 * 3. variableAvailability
 * 4. accessAndEntitlement
 * 5. qualityAndProvenance
 */
export function evaluateAssetCoverage(input: EvaluateAssetCoverageInput): AssetCoverageReport {
  const asset = enrichTwinAsset(input.asset);
  const meta = getAssetMetadata(asset.id);
  const regionScope = asset.regionScope ?? meta.regionScope;
  const regional = isRegionalAsset(asset);
  const role = input.role ?? 'viewer';
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const destinePolicyEnabled = input.destinePolicy?.policyEnabled ?? true;
  const destineBuckets = input.destinePolicy?.buckets;
  const authenticated = input.authenticated ?? true;
  const productionMode = input.productionMode ?? false;

  const sourceMap = new Map<string, DataSourceRecord>();
  for (const s of input.sources) {
    sourceMap.set(s.key, s);
  }

  const destineCollectionMap = new Map<
    string,
    {
      collectionId: string;
      entitlement: 'unlocked' | 'locked' | 'unknown';
      reason?: string;
      itemCount?: number;
    }
  >();
  for (const col of input.destineCollections ?? []) {
    destineCollectionMap.set(col.collectionId, col);
  }

  const obs = [...input.observations].sort((a, b) => a.date.localeCompare(b.date));
  const observedRows = obs.filter((o) => !o.isForecast);
  const forecastRows = obs.filter((o) => o.isForecast);
  const obsSpan = getDateSpan(obs.map((o) => o.date));
  const scoreSpan = getDateSpan(input.riskScores.map((s) => s.date));

  const validAoi = isValidAoiId(input.link?.aoiId);
  const rawAoiStatus = input.link?.aoiStatus ?? 'none';
  const aoiStatus: AssetSourceCoverageEntry['qualityAndProvenance']['aoiStatus'] =
    rawAoiStatus === 'verified' && !validAoi ? 'pending' : rawAoiStatus;
  const hasFootprint = Boolean(input.footprint);
  const hasHydroEligibility =
    (input.link?.glofasLat !== null && input.link?.glofasLat !== undefined) ||
    HYDRO_ELIGIBLE_FALLBACK.has(asset.id);

  const weatherNonNull = {
    precipMm: countNonNull(obs, 'precipMm'),
    tempMaxC: countNonNull(obs, 'tempMaxC'),
    tempMinC: countNonNull(obs, 'tempMinC'),
    et0Mm: countNonNull(obs, 'et0Mm'),
    windMaxKmh: countNonNull(obs, 'windMaxKmh'),
  };
  const dischargeNonNull = countNonNull(obs, 'riverDischargeM3s');

  const validScenes = (input.eoScenes ?? []).filter((sc) => isValidAoiId(sc.aoiId));
  const s2Scenes = validScenes.filter((sc) => sc.provider === 'pc-sentinel2');
  const wofsScenes = validScenes.filter((sc) => sc.provider === 'dea-wofs');
  const hasS2Scene = Boolean(input.link?.latestS2SceneId) || s2Scenes.length > 0;
  const hasWofsScene = Boolean(input.link?.latestWofsSceneId) || wofsScenes.length > 0;

  const coordQualityNote = asset.coordApprox
    ? 'Approximate reference coordinates (reconciliation pending).'
    : asset.coordinateSourceAuthority === 'authoritative'
    ? 'Authoritative reference coordinates.'
    : asset.coordinateSourceAuthority === 'secondary'
    ? 'Secondary reference coordinates (pending authoritative verification).'
    : 'Unverified reference coordinates.';

  const buildEntry = (params: {
    sourceKey: string;
    registryKey: string;
    label: string;
    category: string;
    dataKind: DataClassification;
    spatialStatus: SpatialIntersectionStatus;
    spatialScope: string;
    spatialDetail: string;
    temporalStatus: TemporalAvailabilityStatus;
    minDate: string | null;
    maxDate: string | null;
    observedCount: number;
    forecastCount: number;
    temporalDetail: string;
    expectedVariables: string[];
    nonNullCounts: Record<string, number>;
    policyCategory?: string | null;
    bucketKey?: string | null;
    collectionId?: string | null;
    isProvisional?: boolean;
    requiresKey?: boolean;
    defaultLicence: string;
    defaultAttribution: string;
    defaultUrl: string;
    overrideReason?: string;
    qualityDetail?: string;
  }): AssetSourceCoverageEntry => {
    const src = sourceMap.get(params.registryKey);
    const inSpatial = params.spatialStatus !== 'outside-coverage';
    const collectionEntry = params.collectionId
      ? destineCollectionMap.get(params.collectionId)
      : undefined;

    const access = evaluateAccessStatus({
      source: src,
      inSpatialCoverage: inSpatial,
      requiresConfiguredKey: params.requiresKey,
      policyEnabled: destinePolicyEnabled,
      policyCategory: params.policyCategory,
      bucketKey: params.bucketKey,
      buckets: destineBuckets,
      collectionId: params.collectionId,
      collectionEntry,
      authenticated,
      productionMode,
    });

    const availableVariables: string[] = [];
    const missingVariables: string[] = [];
    for (const v of params.expectedVariables) {
      const count = params.nonNullCounts[v] ?? 0;
      if (count > 0) {
        availableVariables.push(v);
      } else {
        missingVariables.push(v);
      }
    }

    let varStatus: VariableAvailabilityStatus = 'none';
    if (
      !inSpatial ||
      access.status === 'upstream-error' ||
      access.status === 'unavailable' ||
      access.status === 'unconfigured' ||
      access.status === 'restricted'
    ) {
      varStatus = 'none';
    } else if (
      availableVariables.length === params.expectedVariables.length &&
      params.expectedVariables.length > 0
    ) {
      varStatus = 'complete';
    } else if (availableVariables.length > 0) {
      varStatus = 'partial';
    }

    const variableDetail = !inSpatial
      ? 'Excluded by spatial extent.'
      : access.status === 'restricted'
      ? access.detail
      : missingVariables.length === 0 && availableVariables.length > 0
      ? `All expected variables populated (${availableVariables.join(', ')}).`
      : availableVariables.length > 0
      ? `Populated: ${availableVariables.join(', ')}. Missing/null: ${missingVariables.join(', ')}.`
      : `No asset-level non-null values stored for: ${missingVariables.join(', ')}.`;

    const status = deriveOverallStatus({
      spatial: params.spatialStatus,
      temporal: params.temporalStatus,
      variable: varStatus,
      access: access.status,
    });

    let reason = params.overrideReason ?? '';
    if (!reason) {
      if (params.spatialStatus === 'outside-coverage') {
        reason = params.spatialDetail;
      } else if (access.status === 'restricted') {
        reason = access.detail;
      } else if (access.status === 'upstream-error') {
        reason = access.detail;
      } else if (access.status === 'unavailable' || access.status === 'unconfigured') {
        reason = access.detail;
      } else if (status === 'available') {
        reason = `Active asset-level coverage for ${asset.name}.`;
      } else if (varStatus === 'none' || params.temporalStatus === 'none') {
        reason = 'No asset-level observations or verified variable values stored yet.';
      } else if (params.temporalStatus === 'stale') {
        reason = 'Stored observations/sync exceed freshness threshold (stale).';
      } else if (params.spatialStatus === 'point-only') {
        reason = 'Point-level extraction stored; AOI polygon layer not applicable.';
      } else if (params.spatialStatus === 'pending-boundary') {
        reason = 'Point coordinates are linked; verified polygon boundary is still pending.';
      } else if (varStatus === 'partial') {
        reason = `Partial variable coverage (missing: ${missingVariables.join(', ')}).`;
      } else {
        reason = params.temporalDetail;
      }
    }

    const qStatus = qualityStatusForAsset(asset, aoiStatus, Boolean(params.isProvisional));
    const qDetail =
      params.qualityDetail ??
      [
        coordQualityNote,
        asset.sensitivityIsPlaceholder
          ? 'Baseline sensitivity parameters are placeholders.'
          : 'Calibrated sensitivity parameters.',
        aoiStatus === 'verified'
          ? 'Verified AOI polygon linked.'
          : aoiStatus === 'osm-unofficial'
          ? 'Unofficial OSM footprint linked.'
          : 'No verified asset polygon linked.',
      ].join(' ');

    return {
      sourceKey: params.sourceKey,
      label: params.label,
      category: params.category,
      dataKind: params.dataKind,
      status,
      reason,
      spatialIntersection: {
        status: params.spatialStatus,
        scope: params.spatialScope,
        detail: params.spatialDetail,
      },
      temporalAvailability: {
        status: params.temporalStatus,
        minDate: params.minDate,
        maxDate: params.maxDate,
        observedCount: params.observedCount,
        forecastCount: params.forecastCount,
        lastSyncAt: src?.lastSyncAt ?? null,
        detail: params.temporalDetail,
      },
      variableAvailability: {
        status: varStatus,
        availableVariables,
        missingVariables,
        nonNullCounts: params.nonNullCounts,
        detail: variableDetail,
      },
      accessAndEntitlement: {
        status: access.status,
        role,
        sourceStatus: access.sourceStatus,
        policyCategory: params.policyCategory ?? null,
        policyEnabled: params.policyCategory ? destinePolicyEnabled : true,
        bucketKey: params.bucketKey ?? null,
        collectionId: params.collectionId ?? null,
        collectionEntitlement: access.collectionEntitlement,
        detail: access.detail,
      },
      qualityAndProvenance: {
        status: qStatus,
        coordApprox: asset.coordApprox,
        aoiStatus,
        sensitivityIsPlaceholder: asset.sensitivityIsPlaceholder,
        licence: src?.licence ?? params.defaultLicence,
        attribution: src?.attribution ?? params.defaultAttribution,
        sourceUrl: src?.url ?? params.defaultUrl,
        lastError: src?.lastError ?? null,
        detail: qDetail,
      },
    };
  };

  const sources: AssetSourceCoverageEntry[] = [];

  // 1. Open-Meteo Observed Archive & Forecast
  const omSrc = sourceMap.get('open-meteo-forecast');
  const weatherTemporal: TemporalAvailabilityStatus =
    obs.length === 0
      ? 'none'
      : omSrc?.status === 'stale'
      ? 'stale'
      : observedRows.length > 0 && forecastRows.length > 0
      ? isSourceFresh(omSrc?.lastSyncAt ?? obs[obs.length - 1]?.fetchedAt)
        ? 'current'
        : 'stale'
      : observedRows.length > 0
      ? isSourceFresh(omSrc?.lastSyncAt ?? obs[obs.length - 1]?.fetchedAt)
        ? 'historical-only'
        : 'stale'
      : 'forecast-only';

  sources.push(
    buildEntry({
      sourceKey: 'open-meteo-forecast',
      registryKey: 'open-meteo-forecast',
      label: 'Daily Weather Archive & Forecast',
      category: 'Meteorology',
      dataKind: forecastRows.length > 0 && observedRows.length === 0 ? 'forecast' : 'observed',
      spatialStatus: 'point-only',
      spatialScope: 'Global (point grid)',
      spatialDetail: `Snapped to weather grid near ${asset.lat.toFixed(3)}°, ${asset.lon.toFixed(3)}°.`,
      temporalStatus: weatherTemporal,
      minDate: obsSpan.minDate,
      maxDate: obsSpan.maxDate,
      observedCount: observedRows.length,
      forecastCount: forecastRows.length,
      temporalDetail:
        obs.length > 0
          ? `${observedRows.length} observed days and ${forecastRows.length} forecast days stored (${obsSpan.minDate} to ${obsSpan.maxDate}).`
          : 'No daily weather records stored for this asset yet.',
      expectedVariables: ['precipMm', 'tempMaxC', 'tempMinC', 'et0Mm', 'windMaxKmh'],
      nonNullCounts: weatherNonNull,
      defaultLicence: 'CC BY 4.0',
      defaultAttribution: 'Open-Meteo Weather API',
      defaultUrl: 'https://open-meteo.com/',
    })
  );

  // 2. Open-Meteo GloFAS Flood Discharge
  const floodSrc = sourceMap.get('open-meteo-flood');
  const dischargeDates = obs
    .filter((o) => typeof o.riverDischargeM3s === 'number' && Number.isFinite(o.riverDischargeM3s))
    .map((o) => o.date);
  const floodSpan = getDateSpan(dischargeDates);
  const floodTemporal: TemporalAvailabilityStatus =
    !hasHydroEligibility
      ? 'none'
      : dischargeNonNull === 0
      ? 'none'
      : floodSrc?.status === 'stale'
      ? 'stale'
      : isSourceFresh(floodSrc?.lastSyncAt)
      ? 'current'
      : 'stale';

  sources.push(
    buildEntry({
      sourceKey: 'open-meteo-flood',
      registryKey: 'open-meteo-flood',
      label: 'River Discharge (GloFAS)',
      category: 'Hydrology',
      dataKind: 'observed',
      spatialStatus: hasHydroEligibility ? 'point-only' : 'outside-coverage',
      spatialScope: hasHydroEligibility ? 'Hydro-eligible river cell' : 'Non-river / non-hydro asset',
      spatialDetail: hasHydroEligibility
        ? input.link?.glofasLat !== null && input.link?.glofasLon !== null && input.link
          ? `Linked to river discharge cell ${input.link.glofasLat.toFixed(3)}°, ${input.link.glofasLon.toFixed(3)}°.`
          : `Eligible hydro-corridor asset (${asset.id}); awaiting snapped river cell.`
        : 'Asset is not mapped to a GloFAS monitored river corridor.',
      temporalStatus: floodTemporal,
      minDate: dischargeNonNull > 0 ? floodSpan.minDate : null,
      maxDate: dischargeNonNull > 0 ? floodSpan.maxDate : null,
      observedCount: obs.filter((o) => !o.isForecast && typeof o.riverDischargeM3s === 'number' && Number.isFinite(o.riverDischargeM3s)).length,
      forecastCount: obs.filter((o) => o.isForecast && typeof o.riverDischargeM3s === 'number' && Number.isFinite(o.riverDischargeM3s)).length,
      temporalDetail: !hasHydroEligibility
        ? 'Not applicable to this non-hydrology asset.'
        : dischargeNonNull > 0
        ? `${dischargeNonNull} daily discharge values stored (${floodSpan.minDate} to ${floodSpan.maxDate}).`
        : 'No non-null river discharge values stored for this asset.',
      expectedVariables: ['riverDischargeM3s'],
      nonNullCounts: { riverDischargeM3s: dischargeNonNull },
      defaultLicence: 'CC BY 4.0',
      defaultAttribution: 'Copernicus EMS GloFAS via Open-Meteo',
      defaultUrl: 'https://flood-api.open-meteo.com/',
    })
  );

  // 3. ERA5-Land Climate Reanalysis (Point extraction - Global)
  sources.push(
    buildEntry({
      sourceKey: 'destine-era5-point',
      registryKey: 'destine-edh',
      label: 'Climate Reanalysis Point (ERA5-Land)',
      category: 'Climate Reanalysis',
      dataKind: 'observed',
      spatialStatus: 'point-only',
      spatialScope: 'Global (0.1° point extraction)',
      spatialDetail: `On-demand point extraction target at ${asset.lat.toFixed(3)}°, ${asset.lon.toFixed(3)}° (${regionScope.toUpperCase()}). No asset-level series cached in database.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail:
        'No cached asset-level ERA5-Land time series stored; trigger /api/destine/climate for live extraction.',
      expectedVariables: ['t2mMeanC', 'precipMonthlyMm', 'tempAnomalyC'],
      nonNullCounts: {},
      policyCategory: 'extraction',
      bucketKey: 'climate',
      collectionId: 'era5',
      defaultLicence: 'Copernicus / CC BY 4.0',
      defaultAttribution: 'ECMWF ERA5-Land via Earth Data Hub',
      defaultUrl: 'https://earthdatahub.destine.eu/',
    })
  );

  // 4. Botswana 0.5° Climate Reanalysis Grid Overlay (Botswana-only)
  const botswanaGridEligible = meta.coverageEligibility.botswanaClimateGrid;
  sources.push(
    buildEntry({
      sourceKey: 'destine-era5-grid',
      registryKey: 'destine-edh',
      label: 'National 0.5° Climate Reanalysis Grid',
      category: 'Climate Reanalysis',
      dataKind: 'observed',
      spatialStatus: botswanaGridEligible ? 'covered' : 'outside-coverage',
      spatialScope: 'Botswana national grid (0.5°)',
      spatialDetail: botswanaGridEligible
        ? 'Eligible inside the Botswana 0.5° reanalysis grid domain; no per-asset extracted cell cached.'
        : `Excluded: ${asset.country ?? 'Regional'} site is outside the Botswana-only 0.5° climate grid overlay.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail: botswanaGridEligible
        ? 'No cached asset-level grid cell extraction stored; query /api/destine/grid for live values.'
        : 'Outside Botswana national grid domain.',
      expectedVariables: ['gridTempC', 'gridTempAnomalyC', 'gridPrecipAnomalyPct'],
      nonNullCounts: {},
      policyCategory: 'extraction',
      bucketKey: 'grid',
      collectionId: 'era5',
      defaultLicence: 'Copernicus / CC BY 4.0',
      defaultAttribution: 'ECMWF ERA5-Land via Earth Data Hub',
      defaultUrl: 'https://earthdatahub.destine.eu/',
    })
  );

  // 5. CMIP6 Climate Projections (Global coarse grid — no hardcoded static date span)
  sources.push(
    buildEntry({
      sourceKey: 'destine-cmip6',
      registryKey: 'destine-edh',
      label: 'Climate Projections (CMIP6)',
      category: 'Climate Projections',
      dataKind: 'projected',
      spatialStatus: 'point-only',
      spatialScope: 'Global coarse grid (~78–185 km native cell)',
      spatialDetail: `On-demand SSP projection extraction target for ${asset.country ?? regionScope}. Values represent coarse native grid cells, not site-scale downscaling.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail:
        'No cached asset-level CMIP6 extraction stored; query /api/destine/cmip6/extract to populate verified projection dates and values.',
      expectedVariables: ['projectedTempDeltaC', 'projectedPrecipDeltaPct'],
      nonNullCounts: {},
      policyCategory: 'extraction',
      bucketKey: 'cmip6-extract',
      collectionId: 'cmip6',
      isProvisional: true,
      qualityDetail:
        'Coarse GCM native resolution (~78–185 km); treat as regional trend guidance, not microclimate design data.',
      defaultLicence: 'WCRP CMIP6 / CC BY 4.0',
      defaultAttribution: 'CMIP6 via Earth Data Hub',
      defaultUrl: 'https://earthdatahub.destine.eu/',
    })
  );

  // 6. Copernicus DEM GLO-90 Terrain (Global 90 m)
  sources.push(
    buildEntry({
      sourceKey: 'copernicus-glo90',
      registryKey: 'destine-edh',
      label: 'Elevation & Terrain (GLO-90 DEM)',
      category: 'Terrain & Elevation',
      dataKind: 'observed',
      spatialStatus: 'covered',
      spatialScope: 'Global 90 m DSM',
      spatialDetail: `90 m elevation and slope query target around ${asset.lat.toFixed(3)}°, ${asset.lon.toFixed(3)}°; no asset-level terrain metrics cached.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail:
        'No cached asset-level DEM elevation/slope values stored; query /api/destine/terrain for live extraction.',
      expectedVariables: ['elevationM', 'slopeDeg', 'aspectDeg'],
      nonNullCounts: {},
      policyCategory: 'extraction',
      bucketKey: 'terrain',
      collectionId: 'copernicus-dem',
      defaultLicence: 'Copernicus DEM Licence',
      defaultAttribution: 'ESA / Airbus Copernicus DEM GLO-90',
      defaultUrl: 'https://earthdatahub.destine.eu/',
    })
  );

  // 7. CHIRPS Precipitation (Botswana ADM0 mask — never report national recordCount as asset-level)
  const chirpsEligible = meta.coverageEligibility.chirpsBotswanaMask;
  const chirpsSrc = sourceMap.get('chirps-prelim');
  const chirpsReady = Boolean(
    chirpsEligible &&
      chirpsSrc &&
      !['error', 'failed', 'unavailable', 'planned'].includes(chirpsSrc.status)
  );
  sources.push(
    buildEntry({
      sourceKey: 'chirps-prelim',
      registryKey: 'chirps-prelim',
      label: 'Satellite Rainfall (CHIRPS v2/v3)',
      category: 'Precipitation',
      dataKind: 'observed',
      spatialStatus: chirpsEligible ? 'covered' : 'outside-coverage',
      spatialScope: 'Botswana ADM0 masked grid',
      spatialDetail: chirpsEligible
        ? 'Inside the Botswana ADM0-masked CHIRPS extraction domain; no asset-specific series stored.'
        : `Excluded: ${asset.country ?? 'Regional'} site is outside the Botswana ADM0-masked CHIRPS analytics layer.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail: chirpsEligible
        ? chirpsSrc?.status === 'error' || chirpsSrc?.status === 'unavailable'
          ? chirpsSrc.lastError || 'Upstream CHIRPS endpoint currently unavailable.'
          : 'No asset-level CHIRPS extraction cached; retrieve via /api/chirps/rainfall.'
        : 'Outside Botswana ADM0 rainfall mask.',
      expectedVariables: ['chirpsPrecipMm', 'chirpsAnomalyPct'],
      nonNullCounts: {},
      isProvisional: true,
      defaultLicence: 'Public Domain (CHC / UCSB)',
      defaultAttribution: 'Climate Hazards Center CHIRPS',
      defaultUrl: 'https://data.chc.ucsb.edu/products/CHIRPS-2.0/',
    })
  );

  // 8. Botswana Polygon Risk Layers (H3 / ADM1 / ADM2 / HydroBASINS) — modeled/derived
  const polygonEligible = meta.coverageEligibility.botswanaPolygonRisk;
  const polygonSrc = sourceMap.get('polygon-risk');
  const hasPolygonLink = Boolean(
    input.link?.h3Res4 || input.link?.catchmentId || input.link?.adm1Id
  );
  const polygonTemporal: TemporalAvailabilityStatus =
    !polygonEligible || input.riskScores.length === 0
      ? 'none'
      : polygonSrc?.status === 'stale'
      ? 'stale'
      : polygonSrc?.lastSyncAt && !isSourceFresh(polygonSrc.lastSyncAt, 72)
      ? 'stale'
      : 'current';

  sources.push(
    buildEntry({
      sourceKey: 'polygon-risk',
      registryKey: 'polygon-risk',
      label: 'Botswana Risk Polygons (H3 / Catchments / ADM)',
      category: 'Spatial Risk',
      dataKind: 'derived',
      spatialStatus: !polygonEligible
        ? 'outside-coverage'
        : hasPolygonLink
        ? 'covered'
        : 'pending-boundary',
      spatialScope: 'Botswana H3 Res-4/5, HydroBASINS L7, ADM1/ADM2',
      spatialDetail: !polygonEligible
        ? `Excluded: Botswana polygon risk layers do not cover ${asset.country ?? 'SADC regional'} assets.`
        : hasPolygonLink
        ? `Linked: H3 ${input.link?.h3Res4 ?? '—'} · Catchment ${input.link?.catchmentId ?? '—'} · ADM1 ${input.link?.adm1Id ?? '—'}.`
        : 'Eligible in Botswana, awaiting spatial join link.',
      temporalStatus: polygonTemporal,
      minDate: scoreSpan.minDate,
      maxDate: scoreSpan.maxDate,
      observedCount: input.riskScores.filter((s) => !s.isForecast).length,
      forecastCount: input.riskScores.filter((s) => s.isForecast).length,
      temporalDetail: polygonEligible
        ? `${input.riskScores.length} asset risk-score dates computed (${scoreSpan.minDate ?? '—'} to ${scoreSpan.maxDate ?? '—'}).`
        : 'Outside Botswana polygon risk coverage.',
      expectedVariables: ['compositeRisk', 'floodIndex', 'droughtIndex', 'heatIndex'],
      nonNullCounts: {
        compositeRisk: input.riskScores.filter((s) => Number.isFinite(s.compositeRisk)).length,
        floodIndex: input.riskScores.filter((s) => Number.isFinite(s.floodIndex)).length,
        droughtIndex: input.riskScores.filter((s) => Number.isFinite(s.droughtIndex)).length,
        heatIndex: input.riskScores.filter((s) => Number.isFinite(s.heatIndex)).length,
      },
      defaultLicence: 'CC BY 4.0',
      defaultAttribution: 'GCDTP Risk Engine · geoBoundaries · HydroSHEDS',
      defaultUrl: 'https://www.geoboundaries.org/',
    })
  );

  // 9. Sentinel-2 L2A Optical EO
  const s2Src = sourceMap.get('pc-sentinel2');
  const s2Span = getDateSpan(s2Scenes.map((s) => s.datetime.slice(0, 10)));
  const s2Temporal: TemporalAvailabilityStatus = !hasS2Scene
    ? 'none'
    : s2Src?.status === 'stale'
    ? 'stale'
    : 'current';
  sources.push(
    buildEntry({
      sourceKey: 'pc-sentinel2',
      registryKey: 'pc-sentinel2',
      label: 'Optical Earth Observation (Sentinel-2 L2A)',
      category: 'Satellite Observations',
      dataKind: 'observed',
      spatialStatus: aoiStatus === 'verified' || hasFootprint ? 'covered' : 'pending-boundary',
      spatialScope: regional ? 'Global STAC search (no local verified AOI)' : 'Verified AOI or bounded point query',
      spatialDetail: aoiStatus === 'verified' && validAoi
        ? `Verified AOI linked (${input.link?.aoiId}).`
        : hasFootprint
        ? `Unofficial OSM footprint linked (${input.footprint?.osmId}).`
        : 'No verified asset polygon; STAC scene discovery runs on bounded area.',
      temporalStatus: s2Temporal,
      minDate: s2Span.minDate,
      maxDate: s2Span.maxDate,
      observedCount: s2Scenes.length > 0 ? s2Scenes.length : input.link?.latestS2SceneId ? 1 : 0,
      forecastCount: 0,
      temporalDetail: hasS2Scene
        ? `Latest linked scene: ${input.link?.latestS2SceneId ?? s2Scenes[0]?.id} (${s2Scenes.length} cataloged AOI scene(s)).`
        : 'No cached Sentinel-2 scene ID stored for this asset.',
      expectedVariables: ['sceneId', 'cloudCover'],
      nonNullCounts: {
        sceneId: s2Scenes.length > 0 ? s2Scenes.length : input.link?.latestS2SceneId ? 1 : 0,
        cloudCover: s2Scenes.filter((s) => typeof s.cloudCover === 'number' && Number.isFinite(s.cloudCover)).length,
      },
      defaultLicence: 'Copernicus Open Access',
      defaultAttribution: 'ESA Sentinel-2 via Planetary Computer STAC',
      defaultUrl: 'https://planetarycomputer.microsoft.com/',
    })
  );

  // 10. DE Africa Waterbodies / WOfS (Gaborone Dam / Notwane only — no fabricated extent count)
  const wofsEligible = meta.coverageEligibility.gaboroneWaterbodyWfs;
  const wofsSrc = sourceMap.get('dea-waterbodies');
  const wofsSpan = getDateSpan(wofsScenes.map((s) => s.datetime.slice(0, 10)));
  const wofsTemporal: TemporalAvailabilityStatus = !wofsEligible || !hasWofsScene
    ? 'none'
    : wofsSrc?.status === 'stale'
    ? 'stale'
    : 'current';
  sources.push(
    buildEntry({
      sourceKey: 'dea-waterbodies',
      registryKey: 'dea-waterbodies',
      label: 'Surface Water Observations (WOfS / Waterbodies)',
      category: 'Water & Hydrology',
      dataKind: 'observed',
      spatialStatus: wofsEligible ? 'covered' : 'outside-coverage',
      spatialScope: 'Gaborone Dam / Notwane catchment WFS',
      spatialDetail: wofsEligible
        ? 'Verified reservoir polygon intersects DE Africa Waterbodies service.'
        : 'Not applicable: Gaborone/Notwane WFS waterbody integration covers WAT-002 only.',
      temporalStatus: wofsTemporal,
      minDate: wofsSpan.minDate,
      maxDate: wofsSpan.maxDate,
      observedCount: wofsScenes.length > 0 ? wofsScenes.length : input.link?.latestWofsSceneId ? 1 : 0,
      forecastCount: 0,
      temporalDetail: wofsEligible
        ? hasWofsScene
          ? `Latest WOfS scene: ${input.link?.latestWofsSceneId ?? wofsScenes[0]?.id} (${wofsScenes.length} cataloged AOI scene(s)).`
          : 'Eligible reservoir; no WOfS scene ID or extent measurement stored yet.'
        : 'Outside Gaborone/Notwane waterbody WFS scope.',
      expectedVariables: ['surfaceWaterExtentPct', 'wofsSceneId'],
      nonNullCounts: {
        // No numeric percentage field is persisted on EoSceneRecord yet — do not fabricate 1.
        surfaceWaterExtentPct: 0,
        wofsSceneId: wofsScenes.length > 0 ? wofsScenes.length : input.link?.latestWofsSceneId ? 1 : 0,
      },
      defaultLicence: 'CC BY 4.0',
      defaultAttribution: 'Digital Earth Africa WOfS / Waterbodies',
      defaultUrl: 'https://www.digitalearthafrica.org/',
    })
  );

  // 11. Active Thermal & Fire Monitoring (NASA FIRMS — never report national count as asset-level)
  const firmsEligible = !regional;
  const firmsSrc = sourceMap.get('nasa-firms');
  sources.push(
    buildEntry({
      sourceKey: 'nasa-firms',
      registryKey: 'nasa-firms',
      label: 'Active Thermal & Fire Monitoring (FIRMS)',
      category: 'Wildfire & Thermal',
      dataKind: 'observed',
      spatialStatus: firmsEligible ? 'covered' : 'outside-coverage',
      spatialScope: 'Botswana national monitoring bbox',
      spatialDetail: firmsEligible
        ? 'Within the Botswana active-fire monitoring bounding box; no per-asset hotspot intersection cached.'
        : `Excluded: ${asset.country ?? 'Regional'} site is outside the Botswana active-fire ingestion bounding box.`,
      temporalStatus: 'none',
      minDate: null,
      maxDate: null,
      observedCount: 0,
      forecastCount: 0,
      temporalDetail: firmsEligible
        ? firmsSrc?.lastSyncAt
          ? `National bbox feed synced ${firmsSrc.lastSyncAt.slice(0, 16).replace('T', ' ')} UTC (asset-level hotspot count not evaluated).`
          : 'No fire hotspot sync timestamp recorded.'
        : 'Outside Botswana active-fire bounding box.',
      expectedVariables: ['hotspotCount', 'frpMw'],
      nonNullCounts: {
        hotspotCount: 0,
        frpMw: 0,
      },
      requiresKey: true,
      defaultLicence: 'Public Domain (NASA LANCE)',
      defaultAttribution: 'NASA FIRMS VIIRS / MODIS',
      defaultUrl: 'https://firms.modaps.eosdis.nasa.gov/',
    })
  );

  // Summary counts
  const summary = {
    totalSources: sources.length,
    available: 0,
    partial: 0,
    unavailable: 0,
    restricted: 0,
  };
  for (const s of sources) {
    summary[s.status] += 1;
  }

  // Compatible simulation variables derived from actual stored evidence
  const compatibleSimulationVariables: string[] = [];
  if (weatherNonNull.precipMm > 0) compatibleSimulationVariables.push('precipitation');
  if (weatherNonNull.tempMaxC > 0) compatibleSimulationVariables.push('temperature');
  if (weatherNonNull.et0Mm > 0) compatibleSimulationVariables.push('evapotranspiration');
  if (weatherNonNull.windMaxKmh > 0) compatibleSimulationVariables.push('wind_speed_point');
  if (dischargeNonNull > 0 && hasHydroEligibility) compatibleSimulationVariables.push('river_discharge');
  if (input.riskScores.length > 0 && polygonSrc?.status !== 'error' && polygonSrc?.status !== 'failed' && polygonEligible) {
    compatibleSimulationVariables.push('water_balance_risk_index');
  }

  // Explicit honest data gaps
  const dataGaps: string[] = [];
  for (const s of sources) {
    if (s.status === 'unavailable' || s.status === 'restricted') {
      dataGaps.push(`${s.label}: ${s.reason}`);
    }
  }
  dataGaps.push('Gridded wind-field raster overlay is not published by active platform connectors (point-level daily max wind only).');
  if (asset.sensitivityIsPlaceholder) {
    dataGaps.push('Site vulnerability sensitivities and thresholds are placeholder engineering defaults pending operator calibration.');
  }
  if (asset.coordApprox) {
    dataGaps.push('Asset coordinates are approximate reference centroids; site-scale engineering requires surveyed boundaries.');
  }

  return {
    assetId: asset.id,
    assetName: asset.name,
    country: asset.country ?? meta.country,
    regionScope,
    evaluatedAt,
    role,
    summary,
    sources,
    compatibleSimulationVariables,
    dataGaps,
  };
}
