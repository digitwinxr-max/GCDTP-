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
