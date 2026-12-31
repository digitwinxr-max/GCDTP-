import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAssetReportCsv,
  buildAssetReportMarkdown,
  buildAssetReportPayload,
  buildObservedSnapshot,
  sanitizeReportFilename,
} from '../server/assetIntelligence.ts';
import { runScenarioSimulation } from '../server/riskEngine.ts';
import { enrichTwinAsset } from '../src/data/assetMetadata.ts';
import {
  SECTOR_DOMAINS,
  evaluateSectorIndicators,
  resolveDefaultSectorDomain,
} from '../src/data/sectorIndicators.ts';
import { evaluateAssetCoverage } from '../src/services/assetCoverage.ts';
import type {
  AssetIntelligencePayload,
  AssetLinkRecord,
  AssetObservation,
  AssetRiskScore,
  DataSourceRecord,
  TwinAsset,
} from '../src/types/gcdtp.ts';

function makeAsset(overrides: Partial<TwinAsset> & Pick<TwinAsset, 'id' | 'name' | 'sector' | 'lat' | 'lon'>): TwinAsset {
  return enrichTwinAsset({
    type: 'Reference Facility',
    location: 'Test Location',
    coordApprox: false,
    floodSensitivity: 1,
    droughtSensitivity: 1,
    heatSensitivity: 1,
    soilCapacityMm: 100,
    floodThresholdMm: 50,
    heatThresholdC: 35,
    sensitivityIsPlaceholder: true,
    notes: 'Test note',
    updatedAt: '2026-12-30T00:00:00.000Z',
    ...overrides,
  });
}

function makeSources(overrides: Partial<Record<string, Partial<DataSourceRecord>>> = {}): DataSourceRecord[] {
  const now = new Date().toISOString();
  const base: Array<{ key: string; name: string; status: DataSourceRecord['status'] }> = [
    { key: 'open-meteo-forecast', name: 'Open-Meteo Weather', status: 'live' },
    { key: 'open-meteo-flood', name: 'Open-Meteo GloFAS', status: 'live' },
    { key: 'destine-edh', name: 'Earth Data Hub', status: 'authenticated' },
    { key: 'chirps-prelim', name: 'CHIRPS', status: 'live' },
    { key: 'polygon-risk', name: 'Polygon Risk', status: 'live' },
    { key: 'pc-sentinel2', name: 'Sentinel-2', status: 'live' },
    { key: 'dea-waterbodies', name: 'DE Africa Waterbodies', status: 'live' },
    { key: 'nasa-firms', name: 'NASA FIRMS', status: 'live' },
  ];
  return base.map((b) => ({
    key: b.key,
    name: b.name,
    category: 'test',
    mode: 'scheduled',
    status: b.status,
    url: `https://example.org/${b.key}`,
    licence: 'CC BY 4.0',
    attribution: b.name,
    lastSyncAt: now,
    lastError: null,
    recordCount: 10,
    latencyMs: 120,
    feedsLayers: [],
    feedsAssets: [],
    ...overrides[b.key],
  }));
}

function makeObs(assetId: string, opts: { isForecast?: boolean; allNull?: boolean; date?: string } = {}): AssetObservation {
  return {
    assetId,
    date: opts.date ?? (opts.isForecast ? '2026-12-31' : '2026-12-29'),
    isForecast: Boolean(opts.isForecast),
    precipMm: opts.allNull ? null : opts.isForecast ? 12.4 : 4.2,
    tempMaxC: opts.allNull ? null : opts.isForecast ? 33.1 : 31.8,
    tempMinC: opts.allNull ? null : 18.5,
    et0Mm: opts.allNull ? null : 5.4,
    windMaxKmh: opts.allNull ? null : 19.2,
    riverDischargeM3s: opts.allNull ? null : 3.75,
    source: 'open-meteo',
    fetchedAt: new Date().toISOString(),
  };
}

function makeScore(assetId: string): AssetRiskScore {
  return {
    assetId,
    date: '2026-12-29',
    isForecast: false,
    waterStoreMm: 62.5,
    floodIndex: 28,
    droughtIndex: 44,
    heatIndex: 51,
    compositeRisk: 42,
    riskLevel: 'moderate',
    computedAt: new Date().toISOString(),
  };
}

function makeLink(assetId: string, verified = true): AssetLinkRecord {
  return {
    assetId,
    h3Res4: '8497a11ffffffff',
    h3Res5: '8597a113fffffff',
    catchmentId: 'HYBAS-707001',
    adm1Id: 'BW-SE',
    adm2Id: 'BW-SE-01',
    aoiId: verified ? assetId : null,
    aoiStatus: verified ? 'verified' : 'pending',
    neededBoundarySource: null,
    openMeteoLat: -24.7167,
    openMeteoLon: 25.9167,
    glofasLat: -24.7,
    glofasLon: 25.9,
    era5Zone: 'SE-Botswana',
    latestS2SceneId: 'S2A_MSIL2A_20261220',
    latestWofsSceneId: verified ? 'WOFS_20261218' : null,
    updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

test('evaluateAssetCoverage marks Botswana-only feeds outside coverage for regional SADC assets', () => {
  const regionalAsset = makeAsset({
    id: 'REG-NAM-001',
    name: 'Hardap Irrigation Scheme',
    sector: 'Agriculture / Irrigation',
    lat: -24.6197,
    lon: 17.9525,
  });

  const report = evaluateAssetCoverage({
    asset: regionalAsset,
    link: null,
    footprint: null,
    sources: makeSources(),
    observations: [makeObs('REG-NAM-001', { isForecast: false }), makeObs('REG-NAM-001', { isForecast: true })],
    riskScores: [makeScore('REG-NAM-001')],
    role: 'viewer',
  });

  const byKey = new Map(report.sources.map((s) => [s.sourceKey, s]));
  for (const bwOnly of ['destine-era5-grid', 'chirps-prelim', 'polygon-risk', 'dea-waterbodies', 'nasa-firms']) {
    const entry = byKey.get(bwOnly);
    assert.ok(entry, `Expected source ${bwOnly}`);
    assert.equal(entry.spatialIntersection.status, 'outside-coverage', `${bwOnly} must be outside-coverage`);
    assert.equal(entry.status, 'unavailable', `${bwOnly} must be unavailable for REG-NAM-001`);
  }

  assert.equal(byKey.get('destine-era5-point')?.spatialIntersection.status, 'point-only');
  assert.equal(byKey.get('destine-cmip6')?.spatialIntersection.status, 'point-only');
  assert.equal(byKey.get('copernicus-glo90')?.spatialIntersection.status, 'covered');
  assert.equal(byKey.get('open-meteo-forecast')?.variableAvailability.status, 'complete');
});

test('evaluateAssetCoverage activates WFS waterbodies for WAT-002 only and flags upstream errors', () => {
  const wat = makeAsset({
    id: 'WAT-002',
    name: 'Gaborone Dam',
    sector: 'Water / Reservoir',
    lat: -24.7167,
    lon: 25.9167,
  });

  const report = evaluateAssetCoverage({
    asset: wat,
    link: makeLink('WAT-002', true),
    footprint: null,
    sources: makeSources({
      'chirps-prelim': { status: 'error', lastError: 'HTTP 403 from upstream' },
    }),
    observations: [makeObs('WAT-002', { isForecast: false }), makeObs('WAT-002', { isForecast: true })],
    riskScores: [makeScore('WAT-002')],
    role: 'operator',
  });

  const byKey = new Map(report.sources.map((s) => [s.sourceKey, s]));
  assert.equal(byKey.get('dea-waterbodies')?.spatialIntersection.status, 'covered');
  assert.equal(byKey.get('chirps-prelim')?.accessAndEntitlement.status, 'upstream-error');
  assert.equal(byKey.get('chirps-prelim')?.status, 'unavailable');
  assert.match(byKey.get('chirps-prelim')?.reason ?? '', /HTTP 403/);
  assert.equal(byKey.get('polygon-risk')?.status, 'available');
});

test('missing and all-null observations never produce synthetic fallback numbers', () => {
  const asset = makeAsset({
    id: 'ENG-002',
    name: 'Mmadinare Solar Complex',
    sector: 'Energy / Solar',
    lat: -21.8619,
    lon: 27.6986,
  });

  const obs = [makeObs('ENG-002', { isForecast: false, allNull: true })];
  const snapshot = buildObservedSnapshot(obs);
  assert.equal(snapshot.historicalStats.totalPrecipMm, null);
  assert.equal(snapshot.historicalStats.meanTempMaxC, null);
  assert.equal(snapshot.historicalStats.peakTempMaxC, null);
  assert.equal(snapshot.historicalStats.meanEt0Mm, null);
  assert.equal(snapshot.historicalStats.peakWindMaxKmh, null);
  assert.equal(snapshot.historicalStats.peakDischargeM3s, null);

  const coverage = evaluateAssetCoverage({
    asset,
    link: null,
    footprint: null,
    sources: makeSources(),
    observations: obs,
    riskScores: [],
  });
  const om = coverage.sources.find((s) => s.sourceKey === 'open-meteo-forecast');
  assert.equal(om?.variableAvailability.status, 'none');

  const indicators = evaluateSectorIndicators({
    asset,
    link: null,
    latestScore: null,
    observations: snapshot,
    coverage,
    simulationRuns: [],
  });

  assert.equal(SECTOR_DOMAINS.length, 5);
  const peakTemp = indicators['renewable-energy'].find((i) => i.id === 'eng-temp-peak');
  assert.equal(peakTemp?.status, 'unavailable');
  assert.equal(peakTemp?.value, null);
  const windTile = indicators['renewable-energy'].find((i) => i.id === 'eng-wind-grid-tile');
  assert.equal(windTile?.status, 'unavailable');
  assert.match(windTile?.unavailableReason ?? '', /wind-field/i);
});

test('scenario propagation executes through existing runScenarioSimulation for targeted asset', () => {
  const eng = makeAsset({
    id: 'REG-ZAF-001',
    name: 'De Aar Wind Energy Facility',
    sector: 'Energy / Wind',
    lat: -30.7511,
    lon: 23.8619,
  });
  const obsMap = {
    'REG-ZAF-001': [makeObs('REG-ZAF-001', { isForecast: false }), makeObs('REG-ZAF-001', { isForecast: true })],
  };

  const sim = runScenarioSimulation([eng], obsMap, {
    name: 'REG-ZAF-001 Heat Stress',
    scope: 'asset',
    targetAssetId: 'REG-ZAF-001',
    rainMmPerDay: 0,
    tempDeltaC: 6,
    durationDays: 5,
    horizonDays: 10,
  });

  assert.equal(sim.results.length, 10);
  assert.ok(sim.results.every((pt) => pt.assetId === 'REG-ZAF-001'));
  assert.equal(sim.summary.peakAssetId, 'REG-ZAF-001');
  assert.equal(resolveDefaultSectorDomain(eng), 'renewable-energy');
});

test('asset reports include provenance, observed/forecast separation, gaps, and sanitize filenames & CSV formulas', () => {
  const asset = makeAsset({
    id: 'AGR-001',
    name: '=SUM(1,2) Pandamatenga',
    sector: 'Agriculture / Rain-fed',
    lat: -18.5431,
    lon: 25.6431,
  });
  const obs = [makeObs('AGR-001', { isForecast: false }), makeObs('AGR-001', { isForecast: true })];
  const snapshot = buildObservedSnapshot(obs);
  const score = makeScore('AGR-001');
  const coverage = evaluateAssetCoverage({
    asset,
    link: makeLink('AGR-001', false),
    footprint: null,
    sources: makeSources(),
    observations: obs,
    riskScores: [score],
    role: 'viewer',
  });
  const indicatorsByDomain = evaluateSectorIndicators({
    asset,
    link: makeLink('AGR-001', false),
    latestScore: score,
    observations: snapshot,
    coverage,
    simulationRuns: [],
  });

  const payload: AssetIntelligencePayload = {
    asset,
    latestScore: score,
    scoreHistory: [score],
    link: makeLink('AGR-001', false),
    footprint: null,
    alerts: [],
    coverage,
    observations: snapshot,
    indicatorsByDomain,
    defaultDomain: 'agriculture-food-security',
    scenarioContext: {
      targetAssetId: asset.id,
      scope: 'asset',
      sector: 'agriculture',
      lat: asset.lat,
      lon: asset.lon,
      compatibleVariables: coverage.compatibleSimulationVariables,
      recommendedPreset: {
        name: 'AGR-001 Dry-Spell',
        rainMmPerDay: 0,
        tempDeltaC: 2.5,
        durationDays: 21,
        horizonDays: 30,
      },
      baseline: {
        date: score.date,
        waterStoreMm: score.waterStoreMm,
        compositeRisk: score.compositeRisk,
        floodIndex: score.floodIndex,
        droughtIndex: score.droughtIndex,
        heatIndex: score.heatIndex,
      },
      methodology: 'Daily bucket water-balance model.',
      limitations: ['Placeholder sensitivities.'],
    },
    simulationRuns: [],
    dataGaps: coverage.dataGaps,
    scientificLimitations: ['No gridded wind-field raster tile overlay.'],
    generatedAt: '2026-12-30T10:00:00.000Z',
    generatedBy: { email: 'viewer@example.org', role: 'viewer' },
    exportEntitlement: {
      canExportReport: true,
      canRunScenario: false,
      formats: ['json', 'md', 'csv'],
      note: 'Read-only report export enabled for role "viewer".',
    },
  };

  const report = buildAssetReportPayload(payload);
  assert.equal(report.generatedBy.role, 'viewer');
  assert.equal(report.observedAndForecastIndicators.observedCount, 1);
  assert.equal(report.observedAndForecastIndicators.forecastCount, 1);

  const md = buildAssetReportMarkdown(report);
  assert.match(md, /## 1\. Asset Summary/);
  assert.match(md, /## 2\. Verified Source Coverage Inventory/);
  assert.match(md, /## 6\. Data Gaps/);
  assert.match(md, /## 7\. Scientific Limitations/);
  assert.match(md, /viewer@example\.org \(viewer\)/);

  const csv = buildAssetReportCsv(report);
  assert.match(csv, /source_coverage/);
  assert.match(csv, /sector_indicator/);

  assert.equal(sanitizeReportFilename('AGR-001/../../etc', 'md'), 'gcdtp-asset-report-AGR-001_.._.._etc.md');
  assert.ok(!sanitizeReportFilename('WAT-002;rm -rf /', 'csv').includes(';'));
});

test('requireSimulationOperator enforces production operator/admin authorization and ignores x-dev-user', async () => {
  const { requireSimulationOperator } = await import('../server/auth.ts');
  const prevEnv = process.env.NODE_ENV;
  const prevOps = process.env.OPERATOR_EMAILS;
  const prevAdmins = process.env.ADMIN_EMAILS;
  try {
    process.env.NODE_ENV = 'production';
    process.env.OPERATOR_EMAILS = 'ops@gcdtp.org';
    process.env.ADMIN_EMAILS = 'admin@gcdtp.org';

    const runMiddleware = (headers: Record<string, string>) => {
      let nextCalled = false;
      let statusCode = 200;
      let payload: unknown = null;
      const req = {
        header: (name: string) => headers[name.toLowerCase()],
      } as never;
      const res = {
        status: (code: number) => {
          statusCode = code;
          return res;
        },
        json: (body: unknown) => {
          payload = body;
          return res;
        },
      } as never;
      requireSimulationOperator(req, res, () => {
        nextCalled = true;
      });
      return { nextCalled, statusCode, payload };
    };

    // Anonymous rejected
    const anon = runMiddleware({});
    assert.equal(anon.nextCalled, false);
    assert.equal(anon.statusCode, 403);

    // Dev header bypass rejected in production
    const spoofed = runMiddleware({ 'x-dev-user': 'admin@gcdtp.org' });
    assert.equal(spoofed.nextCalled, false);
    assert.equal(spoofed.statusCode, 403);

    // Viewer rejected
    const viewer = runMiddleware({ 'x-goog-authenticated-user-email': 'accounts.google.com:viewer@gcdtp.org' });
    assert.equal(viewer.nextCalled, false);
    assert.equal(viewer.statusCode, 403);

    // Operator allowed
    const op = runMiddleware({ 'x-goog-authenticated-user-email': 'accounts.google.com:ops@gcdtp.org' });
    assert.equal(op.nextCalled, true);
    assert.equal(op.statusCode, 200);
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.OPERATOR_EMAILS = prevOps;
    process.env.ADMIN_EMAILS = prevAdmins;
  }
});

test('validateSimulationRequest rejects NaN, Infinity, invalid ranges, and unknown targetAssetId', async () => {
  const { validateSimulationRequest } = await import('../server/assetIntelligence.ts');
  const assets = [{ id: 'WAT-002' }, { id: 'AGR-001' }];

  assert.equal(validateSimulationRequest({ rainMmPerDay: Number.NaN }, assets).ok, false);
  assert.equal(validateSimulationRequest({ rainMmPerDay: Number.POSITIVE_INFINITY }, assets).ok, false);
  assert.equal(validateSimulationRequest({ tempDeltaC: Number.NEGATIVE_INFINITY }, assets).ok, false);
  assert.equal(validateSimulationRequest({ tempDeltaC: 'NaN' }, assets).ok, false);
  assert.equal(validateSimulationRequest({ rainMmPerDay: 999 }, assets).ok, false);
  assert.equal(validateSimulationRequest({ horizonDays: 3 }, assets).ok, false);
  assert.equal(validateSimulationRequest({ horizonDays: 10, durationDays: 15 }, assets).ok, false);
  assert.equal(validateSimulationRequest({ durationDays: 2.5 }, assets).ok, false);
  assert.equal(validateSimulationRequest({ scope: 'asset', targetAssetId: 'DOES-NOT-EXIST' }, assets).ok, false);
  assert.equal(validateSimulationRequest({ scope: 'asset' }, assets).ok, false);
  assert.equal(validateSimulationRequest({ scope: 'invalid' }, assets).ok, false);

  const valid = validateSimulationRequest(
    { scope: 'asset', targetAssetId: 'WAT-002', rainMmPerDay: 40, tempDeltaC: 2, durationDays: 4, horizonDays: 14 },
    assets
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.params.targetAssetId, 'WAT-002');
    assert.equal(valid.params.rainMmPerDay, 40);
  }
});

test('polygon-risk upstream failure and regional exclusions block all polygon-risk indicators', () => {
  const wat = makeAsset({ id: 'WAT-002', name: 'Gaborone Dam', sector: 'Water', lat: -24.7167, lon: 25.9167 });
  const score = makeScore('WAT-002');
  const obs = [makeObs('WAT-002', { isForecast: false }), makeObs('WAT-002', { isForecast: true })];
  const snapshot = buildObservedSnapshot(obs);
  const link = makeLink('WAT-002', true);

  const failedCov = evaluateAssetCoverage({
    asset: wat,
    link,
    footprint: null,
    sources: makeSources({ 'polygon-risk': { status: 'error', lastError: 'HTTP 429 from api.open-meteo.com' } }),
    observations: obs,
    riskScores: [score],
  });
  const failedInds = Object.values(
    evaluateSectorIndicators({ asset: wat, link, latestScore: score, observations: snapshot, coverage: failedCov, simulationRuns: [] })
  ).flat();

  for (const id of ['min-heat-index', 'min-flood-index', 'agr-drought-index', 'wat-water-store', 'wat-catchment-link']) {
    const ind = failedInds.find((i) => i.id === id);
    assert.ok(ind, `Missing indicator ${id}`);
    assert.equal(ind.status, 'unavailable', `${id} must be unavailable when polygon-risk fails`);
    assert.equal(ind.value, null);
  }

  const regional = makeAsset({ id: 'REG-NAM-001', name: 'Hardap', sector: 'Agriculture', lat: -24.6197, lon: 17.9525 });
  const regCov = evaluateAssetCoverage({
    asset: regional,
    link: null,
    footprint: null,
    sources: makeSources(),
    observations: obs,
    riskScores: [score],
  });
  const regInds = Object.values(
    evaluateSectorIndicators({ asset: regional, link: null, latestScore: score, observations: snapshot, coverage: regCov, simulationRuns: [] })
  ).flat();

  for (const id of ['min-heat-index', 'min-flood-index', 'agr-drought-index', 'wat-water-store', 'wat-catchment-link', 'agr-chirps-mask', 'cli-era5-grid']) {
    const ind = regInds.find((i) => i.id === id);
    assert.equal(ind?.status, 'unavailable', `${id} must be unavailable for REG-NAM-001`);
    assert.equal(ind?.availabilityState, 'outside-coverage');
  }
});

test('DestinE entitlement buckets, locked collections, and unconfigured AOI placeholders are enforced without fabricated counts', async () => {
  const { isValidAoiId } = await import('../src/services/assetCoverage.ts');
  assert.equal(isValidAoiId('unconfigured-min-006'), false);
  assert.equal(isValidAoiId(''), false);
  assert.equal(isValidAoiId('dea-wb-ked7m5wwuf'), true);

  const asset = makeAsset({ id: 'WAT-002', name: 'Gaborone Dam', sector: 'Water', lat: -24.7167, lon: 25.9167 });
  const link: AssetLinkRecord = { ...makeLink('WAT-002', true), aoiId: 'unconfigured-wat-002', latestWofsSceneId: null };
  const cov = evaluateAssetCoverage({
    asset,
    link,
    footprint: null,
    sources: makeSources({ 'nasa-firms': { recordCount: 643 }, 'chirps-prelim': { recordCount: 1054 } }),
    observations: [],
    riskScores: [],
    destinePolicy: {
      policyEnabled: true,
      buckets: {
        climate: { category: 'extraction', max: 30, windowSec: 600 },
        grid: { category: 'extraction', max: 0, windowSec: 600 },
        'cmip6-extract': { category: 'extraction', max: 20, windowSec: 600 },
        terrain: { category: 'extraction', max: 30, windowSec: 600 },
      },
    },
    destineCollections: [
      { collectionId: 'era5', entitlement: 'unlocked' },
      { collectionId: 'cmip6', entitlement: 'locked', reason: 'Upgraded access required.' },
    ],
    authenticated: false,
    productionMode: true,
  });

  const byKey = new Map(cov.sources.map((s) => [s.sourceKey, s]));
  // Anonymous production extraction restricted
  assert.equal(byKey.get('destine-era5-point')?.status, 'restricted');
  // Zero-limit bucket restricted
  assert.equal(byKey.get('destine-era5-grid')?.status, 'restricted');
  // Locked collection restricted + no hardcoded CMIP6 date span
  assert.equal(byKey.get('destine-cmip6')?.status, 'restricted');
  assert.equal(byKey.get('destine-cmip6')?.temporalAvailability.minDate, null);
  assert.equal(byKey.get('destine-cmip6')?.temporalAvailability.maxDate, null);
  // No fabricated national counts or extent counts
  assert.equal(byKey.get('chirps-prelim')?.temporalAvailability.observedCount, 0);
  assert.equal(byKey.get('nasa-firms')?.temporalAvailability.observedCount, 0);
  assert.equal(byKey.get('dea-waterbodies')?.variableAvailability.nonNullCounts.surfaceWaterExtentPct, 0);
  assert.equal(byKey.get('dea-waterbodies')?.status, 'unavailable');
  // Unconfigured AOI downgraded from verified to pending
  assert.equal(byKey.get('pc-sentinel2')?.qualityAndProvenance.aoiStatus, 'pending');
});

test('indicator semantics use derived classification, exact peak dates, standardized units, and ENG-002 approximate flag', () => {
  const eng2 = makeAsset({ id: 'ENG-002', name: 'Mmadinare Solar Complex', sector: 'Energy / Solar PV', lat: -21.8813, lon: 27.7485, coordApprox: false });
  assert.equal(eng2.coordApprox, true, 'ENG-002 must be forced approximate until reconciled');
  assert.equal(eng2.coordinateSourceAuthority, 'secondary');

  const obs = [
    { ...makeObs('ENG-002', { date: '2026-12-27' }), tempMaxC: 39.4, windMaxKmh: 28.0 },
    { ...makeObs('ENG-002', { date: '2026-12-28' }), tempMaxC: 31.0, windMaxKmh: null },
  ];
  const score = makeScore('ENG-002');
  const snapshot = buildObservedSnapshot(obs);
  const oldSync = new Date(Date.now() - 120 * 3600 * 1000).toISOString();
  const cov = evaluateAssetCoverage({
    asset: eng2,
    link: makeLink('ENG-002', false),
    footprint: null,
    sources: makeSources({ 'open-meteo-forecast': { status: 'stale', lastSyncAt: oldSync } }),
    observations: obs,
    riskScores: [score],
  });
  const inds = evaluateSectorIndicators({
    asset: eng2,
    link: makeLink('ENG-002', false),
    latestScore: score,
    observations: snapshot,
    coverage: cov,
    simulationRuns: [],
  });

  const heatIdx = inds['mining-infrastructure'].find((i) => i.id === 'min-heat-index');
  assert.equal(heatIdx?.classification, 'derived');

  const peakTemp = inds['renewable-energy'].find((i) => i.id === 'eng-temp-peak');
  assert.equal(peakTemp?.timestamp, '2026-12-27');
  assert.equal(peakTemp?.windowStart, '2026-12-27');
  assert.equal(peakTemp?.windowEnd, '2026-12-28');
  assert.equal(peakTemp?.availabilityState, 'stale');

  // Latest non-null wind is 2026-12-27 (not stamped with 2026-12-28!)
  const windPt = inds['renewable-energy'].find((i) => i.id === 'eng-wind-point');
  assert.equal(windPt?.timestamp, '2026-12-27');
  assert.equal(windPt?.value, 28);

  // Standardized ET0 units
  const et0 = inds['agriculture-food-security'].find((i) => i.id === 'agr-et0-mean');
  assert.equal(et0?.unit, 'mm/day');
  assert.match(et0?.formattedValue ?? '', /mm\/day$/);

  // Pending AOI indicator must be unavailable
  const aoi = inds['mining-infrastructure'].find((i) => i.id === 'min-boundary-status');
  assert.equal(aoi?.status, 'unavailable');

  // Numeric indicators never carry string placeholders
  for (const ind of Object.values(inds).flat()) {
    if (ind.unit === 'mm' || ind.unit === '°C' || ind.unit === '%') {
      assert.ok(ind.value === null || typeof ind.value === 'number', `Numeric indicator ${ind.id} has non-numeric value: ${String(ind.value)}`);
    }
  }
});
