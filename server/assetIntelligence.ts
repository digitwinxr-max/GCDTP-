import {
  enrichTwinAsset,
  getAssetCoverageLimitations,
  getAssetMetadata,
  getAssetTier,
} from '../src/data/assetMetadata.ts';
import {
  evaluateSectorIndicators,
  resolveDefaultSectorDomain,
} from '../src/data/sectorIndicators.ts';
import { evaluateAssetCoverage, isValidAoiId } from '../src/services/assetCoverage.ts';
import type {
  AssetIntelligencePayload,
  AssetObservation,
  AssetReportPayload,
  AssetScenarioAssumptionPayload,
  SectorId,
  SimulationRunRecord,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import type { AuthIdentity } from './auth.ts';
import { getDbAdapter } from './db.ts';
import { getDestineAccessSnapshot } from './destineAccess.ts';
import { getCachedDestineStatus } from './destineEdh.ts';

export interface ValidatedSimulationParams {
  name: string;
  scope: 'portfolio' | 'asset';
  targetAssetId: string | null;
  rainMmPerDay: number;
  tempDeltaC: number;
  durationDays: number;
  horizonDays: number;
}

export type SimulationValidationResult =
  | { ok: true; params: ValidatedSimulationParams }
  | { ok: false; error: string };

function parseBoundedNumber(
  raw: unknown,
  fallback: number,
  field: string,
  min: number,
  max: number,
  integer = false
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return { ok: false, error: `Invalid "${field}": expected a finite number.` };
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    return { ok: false, error: `Invalid "${field}": expected a finite number.` };
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return { ok: false, error: `Invalid "${field}": NaN and Infinity are not permitted.` };
  }
  if (integer && !Number.isInteger(num)) {
    return { ok: false, error: `Invalid "${field}": expected an integer between ${min} and ${max}.` };
  }
  if (num < min || num > max) {
    return { ok: false, error: `Invalid "${field}": must be between ${min} and ${max}.` };
  }
  return { ok: true, value: num };
}

/**
 * Validates POST /api/simulate request parameters against strict numeric bounds and existing asset IDs.
 */
export function validateSimulationRequest(
  rawBody: unknown,
  assets: Array<Pick<TwinAsset, 'id'>>
): SimulationValidationResult {
  if (rawBody !== undefined && (rawBody === null || typeof rawBody !== 'object' || Array.isArray(rawBody))) {
    return { ok: false, error: 'Invalid simulation payload: expected a JSON object.' };
  }
  const body = (rawBody ?? {}) as Record<string, unknown>;

  if (body.scope !== undefined && body.scope !== 'portfolio' && body.scope !== 'asset') {
    return { ok: false, error: 'Invalid "scope": must be "portfolio" or "asset".' };
  }
  const scope: 'portfolio' | 'asset' = body.scope === 'asset' ? 'asset' : 'portfolio';

  let targetAssetId: string | null = null;
  if (scope === 'asset') {
    if (typeof body.targetAssetId !== 'string' || !body.targetAssetId.trim()) {
      return { ok: false, error: 'Invalid "targetAssetId": an existing asset ID is required for scope "asset".' };
    }
    const candidate = body.targetAssetId.trim();
    const exists = assets.some((a) => a.id === candidate);
    if (!exists) {
      return { ok: false, error: `Unknown targetAssetId "${candidate}".` };
    }
    targetAssetId = candidate;
  } else if (body.targetAssetId !== undefined && body.targetAssetId !== null && body.targetAssetId !== '') {
    if (typeof body.targetAssetId !== 'string' || !assets.some((a) => a.id === body.targetAssetId)) {
      return { ok: false, error: 'Invalid "targetAssetId": asset does not exist.' };
    }
    targetAssetId = body.targetAssetId;
  }

  const rain = parseBoundedNumber(body.rainMmPerDay, 55, 'rainMmPerDay', 0, 200);
  if (!rain.ok) return rain;
  const temp = parseBoundedNumber(body.tempDeltaC, 1.5, 'tempDeltaC', -5, 12);
  if (!temp.ok) return temp;
  const horizon = parseBoundedNumber(body.horizonDays, 14, 'horizonDays', 7, 60, true);
  if (!horizon.ok) return horizon;
  const duration = parseBoundedNumber(body.durationDays, Math.min(3, horizon.value), 'durationDays', 1, horizon.value, true);
  if (!duration.ok) return duration;

  if (body.name !== undefined && typeof body.name !== 'string') {
    return { ok: false, error: 'Invalid "name": expected a string.' };
  }
  const rawName = typeof body.name === 'string' ? body.name.trim() : '';
  if (rawName.length > 160) {
    return { ok: false, error: 'Invalid "name": must be 160 characters or fewer.' };
  }
  const name =
    rawName || `${scope === 'asset' ? targetAssetId : 'Portfolio'} · ${rain.value}mm · ${duration.value}d`;

  return {
    ok: true,
    params: {
      name,
      scope,
      targetAssetId,
      rainMmPerDay: rain.value,
      tempDeltaC: temp.value,
      durationDays: duration.value,
      horizonDays: horizon.value,
    },
  };
}

function meanNonNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return Number((sum / valid.length).toFixed(2));
}

function sumNonNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return Number(valid.reduce((acc, v) => acc + v, 0).toFixed(2));
}

function maxNonNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return Number(Math.max(...valid).toFixed(2));
}

export function buildObservedSnapshot(observations: AssetObservation[]) {
  const sorted = [...observations].sort((a, b) => a.date.localeCompare(b.date));
  const observedPoints = sorted.filter((o) => !o.isForecast);
  const forecastPoints = sorted.filter((o) => o.isForecast);
  const latestObserved = observedPoints.length > 0 ? observedPoints[observedPoints.length - 1] : null;
  const latestForecast = forecastPoints.length > 0 ? forecastPoints[0] : null;

  return {
    latestDate: sorted.length > 0 ? sorted[sorted.length - 1].date : null,
    latestObservedDate: latestObserved?.date ?? null,
    latestForecastDate: forecastPoints.length > 0 ? forecastPoints[forecastPoints.length - 1].date : null,
    observedWindowDays: observedPoints.length,
    forecastWindowDays: forecastPoints.length,
    observedPoints,
    forecastPoints,
    latestObserved,
    latestForecast,
    historicalStats: {
      totalPrecipMm: sumNonNull(observedPoints.map((o) => o.precipMm)),
      meanTempMaxC: meanNonNull(observedPoints.map((o) => o.tempMaxC)),
      peakTempMaxC: maxNonNull(observedPoints.map((o) => o.tempMaxC)),
      meanEt0Mm: meanNonNull(observedPoints.map((o) => o.et0Mm)),
      peakWindMaxKmh: maxNonNull(observedPoints.map((o) => o.windMaxKmh)),
      peakDischargeM3s: maxNonNull(observedPoints.map((o) => o.riverDischargeM3s)),
      observationCount: observedPoints.length,
    },
  };
}

function primaryBackendSector(asset: TwinAsset): SectorId {
  const enriched = enrichTwinAsset(asset);
  const firstTag = enriched.sectorTags?.[0];
  if (firstTag) return firstTag;
  const s = enriched.sector.toLowerCase();
  if (s.includes('min') || s.includes('urban') || s.includes('transp')) return 'mining';
  if (s.includes('agri')) return 'agriculture';
  if (s.includes('energ') || s.includes('solar') || s.includes('wind')) return 'energy';
  return 'water';
}

function recommendedPresetForAsset(asset: TwinAsset, sector: SectorId) {
  if (sector === 'water') {
    return {
      name: `${asset.id} Catchment Flood Stress`,
      rainMmPerDay: 55,
      tempDeltaC: 0.5,
      durationDays: 3,
      horizonDays: 14,
    };
  }
  if (sector === 'agriculture') {
    return {
      name: `${asset.id} Extended Dry-Spell Stress`,
      rainMmPerDay: 0,
      tempDeltaC: 2.5,
      durationDays: 21,
      horizonDays: 30,
    };
  }
  if (sector === 'energy') {
    return {
      name: `${asset.id} Ambient Heat Derating Stress`,
      rainMmPerDay: 0,
      tempDeltaC: 6,
      durationDays: 7,
      horizonDays: 14,
    };
  }
  return {
    name: `${asset.id} Operational Heat & Storm Stress`,
    rainMmPerDay: 45,
    tempDeltaC: 4,
    durationDays: 4,
    horizonDays: 14,
  };
}

function filterRunsForAsset(runs: SimulationRunRecord[], assetId: string): SimulationRunRecord[] {
  return runs.filter(
    (r) =>
      r.targetAssetId === assetId ||
      r.results.some((pt) => pt.assetId === assetId)
  );
}

export async function buildAssetIntelligencePayload(
  assetId: string,
  identity: AuthIdentity
): Promise<AssetIntelligencePayload | null> {
  const normalizedId = String(assetId || '').trim();
  if (!normalizedId || normalizedId.length > 64) return null;

  const db = getDbAdapter();
  const assets = await db.listAssets();
  const rawAsset = assets.find((a) => a.id === normalizedId);
  if (!rawAsset) return null;

  const asset = enrichTwinAsset(rawAsset);
  const [observations, riskScores, link, footprint, sources, alerts, allRuns] =
    await Promise.all([
      db.listObservations(asset.id),
      db.listRiskScores(asset.id),
      db.getAssetLink(asset.id),
      db.getAssetFootprint(asset.id),
      db.listDataSources(),
      db.listAlerts(),
      db.listSimulationRuns(20),
    ]);

  // Resolve actual asset_links.aoiId before querying EO scenes; exclude unconfigured placeholders.
  const eoScenes = isValidAoiId(link?.aoiId)
    ? await db.listEoScenes(link.aoiId)
    : [];

  const sortedScores = [...riskScores].sort((a, b) => a.date.localeCompare(b.date));
  const latestScore =
    [...sortedScores].reverse().find((s) => !s.isForecast) ??
    sortedScores[sortedScores.length - 1] ??
    null;

  const destinePolicy = getDestineAccessSnapshot();
  const cachedDestine = getCachedDestineStatus();
  const coverage = evaluateAssetCoverage({
    asset,
    link,
    footprint,
    sources,
    observations,
    riskScores: sortedScores,
    eoScenes,
    destinePolicy: {
      policyEnabled: destinePolicy.policyEnabled,
      buckets: destinePolicy.buckets,
    },
    destineCollections: cachedDestine?.collections.map((c) => ({
      collectionId: c.collectionId,
      entitlement:
        c.entitlement === 'unlocked'
          ? ('unlocked' as const)
          : c.entitlement === 'locked-upgraded-access' || c.entitlement === 'auth-failed'
          ? ('locked' as const)
          : ('unknown' as const),
      reason: c.note,
      itemCount: c.itemCount,
    })),
    authenticated: identity.email !== 'anonymous@local',
    productionMode: process.env.NODE_ENV === 'production',
    role: identity.role,
  });

  const observedSnapshot = buildObservedSnapshot(observations);
  const assetRuns = filterRunsForAsset(allRuns, asset.id).slice(0, 8);
  const indicatorsByDomain = evaluateSectorIndicators({
    asset,
    link,
    latestScore,
    observations: observedSnapshot,
    coverage,
    simulationRuns: assetRuns,
  });

  const sector = primaryBackendSector(asset);
  const scenarioLimitations = [
    'Stress-test outputs are simulated synthetic perturbations applied to the existing water-balance risk engine.',
    'Do not treat index outputs (0–100) as calibrated 2D hydraulic flood depths, structural failure probabilities, or bankable yield guarantees.',
    ...getAssetCoverageLimitations(asset),
  ];
  if (asset.sensitivityIsPlaceholder) {
    scenarioLimitations.push(
      `Asset sensitivity weights and thresholds (flood ${asset.floodThresholdMm} mm, heat ${asset.heatThresholdC}°C) are placeholder engineering defaults.`
    );
  }

  const scenarioContext: AssetScenarioAssumptionPayload = {
    targetAssetId: asset.id,
    scope: 'asset',
    sector,
    lat: asset.lat,
    lon: asset.lon,
    compatibleVariables: coverage.compatibleSimulationVariables,
    recommendedPreset: recommendedPresetForAsset(asset, sector),
    baseline: {
      date: latestScore?.date ?? null,
      waterStoreMm: latestScore?.waterStoreMm ?? null,
      compositeRisk: latestScore?.compositeRisk ?? null,
      floodIndex: latestScore?.floodIndex ?? null,
      droughtIndex: latestScore?.droughtIndex ?? null,
      heatIndex: latestScore?.heatIndex ?? null,
    },
    methodology:
      'Daily bucket water-balance model combining precipitation forcing, FAO-56 ET₀ loss, temperature anomaly sensitivity, and asset-specific thresholds via /api/simulate.',
    limitations: scenarioLimitations,
  };

  const scientificLimitations = Array.from(
    new Set([
      ...getAssetCoverageLimitations(asset),
      ...(asset.coordApprox
        ? ['Coordinates represent an approximate reference centroid pending official surveyed polygon boundaries.']
        : []),
      ...(asset.sensitivityIsPlaceholder
        ? ['Risk sensitivities and operational thresholds are placeholder defaults until calibrated with operator records.']
        : []),
      'CMIP6 climate projections use coarse native global grid cells (~78–185 km), not site-level statistical downscaling.',
      'No gridded wind-field raster tile overlay is active; wind analysis uses point-level 10 m daily maximum speeds.',
      'Observed, forecast, projected, and simulated values are strictly separated and never substituted with synthetic defaults.',
    ])
  );

  const canRunScenario =
    identity.role === 'operator' ||
    identity.role === 'admin' ||
    process.env.NODE_ENV !== 'production';

  return {
    asset,
    latestScore,
    scoreHistory: sortedScores.slice(-30),
    link,
    footprint,
    alerts: alerts.filter((a) => a.assetId === asset.id),
    coverage,
    observations: observedSnapshot,
    indicatorsByDomain,
    defaultDomain: resolveDefaultSectorDomain(asset),
    scenarioContext,
    simulationRuns: assetRuns,
    dataGaps: coverage.dataGaps,
    scientificLimitations,
    generatedAt: new Date().toISOString(),
    generatedBy: {
      email: identity.email,
      role: identity.role,
    },
    exportEntitlement: {
      canExportReport: true,
      canRunScenario,
      formats: ['json', 'md', 'csv'],
      note: canRunScenario
        ? `Export and scenario execution enabled for role "${identity.role}".`
        : `Read-only report export enabled for role "${identity.role}"; scenario execution requires operator/admin privileges in production.`,
    },
  };
}

export function buildAssetReportPayload(payload: AssetIntelligencePayload): AssetReportPayload {
  const meta = getAssetMetadata(payload.asset.id);
  const allIndicators = Object.values(payload.indicatorsByDomain).flat();
  const scenarioResults = payload.simulationRuns.map((run) => {
    const pts = run.results.filter((pt) => pt.assetId === payload.asset.id);
    const peak =
      pts.length > 0
        ? pts.reduce((best, cur) => (cur.compositeRisk > best.compositeRisk ? cur : best))
        : null;
    return {
      id: run.id,
      name: run.name,
      createdAt: run.createdAt,
      params: run.params,
      summary: run.summary,
      assetPeakComposite: peak?.compositeRisk ?? null,
      assetPeakDate: peak?.date ?? null,
    };
  });

  return {
    reportVersion: '1.0',
    generatedAt: payload.generatedAt,
    generatedBy: payload.generatedBy,
    assetSummary: {
      id: payload.asset.id,
      name: payload.asset.name,
      country: payload.asset.country ?? meta.country,
      regionScope: payload.asset.regionScope ?? meta.regionScope,
      assetTier: getAssetTier(payload.asset),
      sector: payload.asset.sector,
      type: payload.asset.type,
      location: payload.asset.location,
      lat: payload.asset.lat,
      lon: payload.asset.lon,
      coordApprox: payload.asset.coordApprox,
      coordinateSource: payload.asset.coordinateSource ?? null,
      operationalStatus: payload.asset.operationalStatus ?? null,
      capacityLabel: payload.asset.capacityLabel ?? null,
      sensitivityIsPlaceholder: payload.asset.sensitivityIsPlaceholder,
    },
    latestRiskScore: payload.latestScore,
    sourceInventory: payload.coverage.sources,
    observedAndForecastIndicators: {
      observedCount: payload.observations.observedWindowDays,
      forecastCount: payload.observations.forecastWindowDays,
      latestObserved: payload.observations.latestObserved,
      latestForecast: payload.observations.latestForecast,
      historicalStats: payload.observations.historicalStats,
    },
    sectorIndicators: allIndicators,
    scenarioResults,
    dataGaps: payload.dataGaps,
    scientificLimitations: payload.scientificLimitations,
    exportEntitlement: payload.exportEntitlement,
  };
}

function escapeMd(val: unknown): string {
  return String(val ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function buildAssetReportMarkdown(report: AssetReportPayload): string {
  const lines: string[] = [];
  const a = report.assetSummary;
  lines.push(`# GCDTP Asset Intelligence Report — ${escapeMd(a.name)} (${escapeMd(a.id)})`);
  lines.push('');
  lines.push(`- **Generated at:** ${report.generatedAt}`);
  lines.push(`- **Generated by:** ${escapeMd(report.generatedBy.email)} (${report.generatedBy.role})`);
  lines.push(`- **Report version:** ${report.reportVersion}`);
  lines.push('');
  lines.push('## 1. Asset Summary');
  lines.push('');
  lines.push(`- **Country / Scope:** ${escapeMd(a.country)} (${a.regionScope.toUpperCase()})`);
  lines.push(`- **Tier:** ${a.assetTier}`);
  lines.push(`- **Sector / Type:** ${escapeMd(a.sector)} · ${escapeMd(a.type)}`);
  lines.push(`- **Location:** ${escapeMd(a.location)}`);
  const meta = getAssetMetadata(a.id);
  const coordLabel = a.coordApprox
    ? 'approximate'
    : meta.coordinateSourceAuthority === 'authoritative'
    ? 'authoritative reference'
    : meta.coordinateSourceAuthority === 'secondary'
    ? 'secondary reference — pending authoritative verification'
    : 'unverified reference';
  lines.push(`- **Coordinates:** ${a.lat.toFixed(5)}, ${a.lon.toFixed(5)} (${coordLabel})`);
  if (a.coordinateSource) lines.push(`- **Coordinate source:** ${escapeMd(a.coordinateSource)}`);
  if (a.operationalStatus) lines.push(`- **Operational status:** ${escapeMd(a.operationalStatus)}`);
  if (a.capacityLabel) lines.push(`- **Capacity:** ${escapeMd(a.capacityLabel)}`);
  lines.push('');

  if (report.latestRiskScore) {
    const s = report.latestRiskScore;
    lines.push('### Latest Risk Score');
    lines.push(
      `Date ${s.date} (${s.isForecast ? 'forecast' : 'observed'}): Composite **${s.compositeRisk}/100** (${s.riskLevel}), Flood ${s.floodIndex}, Drought ${s.droughtIndex}, Heat ${s.heatIndex}, Water Store ${s.waterStoreMm} mm.`
    );
    lines.push('');
  }

  lines.push('## 2. Verified Source Coverage Inventory');
  lines.push('');
  lines.push('| Source | Kind | Status | Spatial | Temporal | Variables | Access | Reason |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const src of report.sourceInventory) {
    lines.push(
      `| ${escapeMd(src.label)} | ${src.dataKind} | ${src.status} | ${src.spatialIntersection.status} | ${src.temporalAvailability.status} | ${src.variableAvailability.status} | ${src.accessAndEntitlement.status} | ${escapeMd(src.reason)} |`
    );
  }
  lines.push('');

  lines.push('## 3. Observed & Forecast Weather Summary');
  lines.push('');
  const hs = report.observedAndForecastIndicators.historicalStats;
  lines.push(`- **Observed days stored:** ${report.observedAndForecastIndicators.observedCount}`);
  lines.push(`- **Forecast days stored:** ${report.observedAndForecastIndicators.forecastCount}`);
  lines.push(`- **Cumulative observed rainfall:** ${hs.totalPrecipMm !== null ? `${hs.totalPrecipMm} mm` : 'Unavailable'}`);
  lines.push(`- **Mean observed max temperature:** ${hs.meanTempMaxC !== null ? `${hs.meanTempMaxC} °C` : 'Unavailable'}`);
  lines.push(`- **Peak observed max temperature:** ${hs.peakTempMaxC !== null ? `${hs.peakTempMaxC} °C` : 'Unavailable'}`);
  lines.push(`- **Mean observed ET0:** ${hs.meanEt0Mm !== null ? `${hs.meanEt0Mm} mm/day` : 'Unavailable'}`);
  lines.push(`- **Peak observed wind (10 m):** ${hs.peakWindMaxKmh !== null ? `${hs.peakWindMaxKmh} km/h` : 'Unavailable'}`);
  lines.push(`- **Peak river discharge (GloFAS):** ${hs.peakDischargeM3s !== null ? `${hs.peakDischargeM3s} m³/s` : 'Unavailable'}`);
  lines.push('');

  lines.push('## 4. Sector Indicators');
  lines.push('');
  lines.push('| Domain | Indicator | Value | Classification | Status | Source | Timestamp | Notes |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const ind of report.sectorIndicators) {
    const note = ind.status === 'unavailable' ? ind.unavailableReason ?? '' : ind.caveat ?? ind.coverageLabel;
    lines.push(
      `| ${escapeMd(ind.domain)} | ${escapeMd(ind.label)} | ${escapeMd(ind.formattedValue)} | ${ind.classification} | ${ind.status} | ${escapeMd(ind.source)} | ${escapeMd(ind.timestamp ?? '—')} | ${escapeMd(note)} |`
    );
  }
  lines.push('');

  lines.push('## 5. Scenario Simulation Results');
  lines.push('');
  if (report.scenarioResults.length === 0) {
    lines.push('No persisted scenario simulation runs reference this asset yet.');
  } else {
    lines.push('| Scenario | Date | Rain (mm/d) | Temp Δ (°C) | Duration | Asset Peak Composite | Peak Date |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const run of report.scenarioResults) {
      lines.push(
        `| ${escapeMd(run.name)} | ${run.createdAt.slice(0, 10)} | ${run.params.rainMmPerDay} | ${run.params.tempDeltaC} | ${run.params.durationDays}d | ${run.assetPeakComposite !== null ? `${run.assetPeakComposite}/100` : '—'} | ${escapeMd(run.assetPeakDate ?? '—')} |`
      );
    }
  }
  lines.push('');

  lines.push('## 6. Data Gaps');
  lines.push('');
  for (const gap of report.dataGaps) {
    lines.push(`- ${escapeMd(gap)}`);
  }
  lines.push('');

  lines.push('## 7. Scientific Limitations');
  lines.push('');
  for (const lim of report.scientificLimitations) {
    lines.push(`- ${escapeMd(lim)}`);
  }
  lines.push('');
  lines.push(`> Entitlement note: ${escapeMd(report.exportEntitlement.note)}`);

  return `${lines.join('\n')}\n`;
}

function csvCell(raw: unknown): string {
  let str = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildAssetReportCsv(report: AssetReportPayload): string {
  const rows: string[] = [];
  rows.push(
    [
      'section',
      'assetId',
      'domainOrCategory',
      'name',
      'variable',
      'value',
      'unit',
      'classification',
      'status',
      'source',
      'timestamp',
      'notes',
    ].join(',')
  );

  for (const src of report.sourceInventory) {
    rows.push(
      [
        csvCell('source_coverage'),
        csvCell(report.assetSummary.id),
        csvCell(src.category),
        csvCell(src.label),
        csvCell(src.variableAvailability.availableVariables.join('; ')),
        csvCell(src.status),
        csvCell(''),
        csvCell(src.dataKind),
        csvCell(src.spatialIntersection.status),
        csvCell(src.qualityAndProvenance.attribution),
        csvCell(src.temporalAvailability.lastSyncAt ?? ''),
        csvCell(src.reason),
      ].join(',')
    );
  }

  for (const ind of report.sectorIndicators) {
    rows.push(
      [
        csvCell('sector_indicator'),
        csvCell(report.assetSummary.id),
        csvCell(ind.domain),
        csvCell(ind.label),
        csvCell(ind.variable),
        csvCell(ind.value ?? ''),
        csvCell(ind.unit),
        csvCell(ind.classification),
        csvCell(ind.status),
        csvCell(ind.source),
        csvCell(ind.timestamp ?? ''),
        csvCell(ind.unavailableReason ?? ind.caveat ?? ind.coverageLabel),
      ].join(',')
    );
  }

  for (const run of report.scenarioResults) {
    rows.push(
      [
        csvCell('scenario_simulation'),
        csvCell(report.assetSummary.id),
        csvCell(run.params.scope),
        csvCell(run.name),
        csvCell('compositeRiskPeak'),
        csvCell(run.assetPeakComposite ?? ''),
        csvCell('/100'),
        csvCell('simulated'),
        csvCell('available'),
        csvCell('GCDTP Simulation Engine'),
        csvCell(run.assetPeakDate ?? run.createdAt),
        csvCell(`rain=${run.params.rainMmPerDay}mm/d; tempDelta=${run.params.tempDeltaC}C; duration=${run.params.durationDays}d`),
      ].join(',')
    );
  }

  return `${rows.join('\n')}\n`;
}

export function sanitizeReportFilename(assetId: string, ext: 'json' | 'md' | 'csv'): string {
  const safeId = String(assetId || 'asset').replace(/[^A-Za-z0-9._-]/g, '_');
  return `gcdtp-asset-report-${safeId}.${ext}`;
}
