import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { latLngToCell } from 'h3-js';
import {
  RISK_THRESHOLDS,
  classifyRiskLevel,
  computeAssetRiskSeries,
  computePolygonRiskSeries,
  getDayOfYear,
  runScenarioSimulation,
  type BaselineDoyStats,
} from '../server/riskEngine.ts';
import type { TwinAsset } from '../src/types/gcdtp.ts';

const makeAsset = (overrides: Partial<TwinAsset>): TwinAsset => ({
  id: 'TEST-001',
  name: 'Test Asset',
  sector: 'Water / Basin',
  type: 'Test',
  location: 'Botswana',
  lat: -24.65,
  lon: 25.91,
  coordApprox: true,
  floodSensitivity: 1.0,
  droughtSensitivity: 1.0,
  heatSensitivity: 1.0,
  soilCapacityMm: 120,
  floodThresholdMm: 50,
  heatThresholdC: 35,
  sensitivityIsPlaceholder: true,
  notes: '',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

test('RISK_THRESHOLDS exports calibrated cutoffs and classifyRiskLevel uses them', () => {
  assert.deepEqual(RISK_THRESHOLDS, { moderate: 30, high: 55, critical: 75 });
  assert.equal(classifyRiskLevel(29), 'low');
  assert.equal(classifyRiskLevel(30), 'moderate');
  assert.equal(classifyRiskLevel(54), 'moderate');
  assert.equal(classifyRiskLevel(55), 'high');
  assert.equal(classifyRiskLevel(74), 'high');
  assert.equal(classifyRiskLevel(75), 'critical');
});

test('30-day dry spell: drought rises monotonically, store > 0 until at least day 20 at ET0 5.5', () => {
  const asset = makeAsset({ id: 'WAT-002', droughtSensitivity: 1.25, soilCapacityMm: 120 });
  const days = Array.from({ length: 30 }, (_, idx) => {
    const dt = new Date(Date.UTC(2026, 5, 1 + idx));
    return {
      date: dt.toISOString().slice(0, 10),
      isForecast: true,
      precipMm: 0,
      tempMaxC: 34,
      et0Mm: 5.5,
      riverDischargeM3s: null,
    };
  });

  const series = computeAssetRiskSeries(asset, days, 60);
  assert.equal(series.length, 30);

  for (let i = 1; i < series.length; i++) {
    assert.ok(
      series[i].droughtIndex >= series[i - 1].droughtIndex,
      `Expected monotonic drought rise at day ${i}: ${series[i - 1].droughtIndex} -> ${series[i].droughtIndex}`
    );
  }
  assert.ok(series[29].droughtIndex > series[0].droughtIndex);

  for (let i = 0; i <= 20; i++) {
    assert.ok(
      series[i].waterStoreMm > 0,
      `Expected evaporation stress to keep store > 0 through day ${i}, got ${series[i].waterStoreMm}`
    );
  }
  assert.ok(series[0].waterStoreMm > series[20].waterStoreMm);
});

test('3-day storm (55 mm/day) spikes flood risk more for Gaborone CBD (1.3) than Jwaneng (0.6)', () => {
  const gaboroneCbd = makeAsset({
    id: 'URB-003',
    name: 'Gaborone CBD',
    floodSensitivity: 1.3,
    floodThresholdMm: 42,
    soilCapacityMm: 90,
  });
  const jwaneng = makeAsset({
    id: 'MIN-007',
    name: 'Jwaneng Diamond Mine',
    floodSensitivity: 0.6,
    floodThresholdMm: 65,
    soilCapacityMm: 115,
  });

  const stormDays = [0, 1, 2, 3, 4].map((d) => ({
    date: `2026-02-0${d + 1}`,
    isForecast: true,
    precipMm: d < 3 ? 55 : 0,
    tempMaxC: 27,
    et0Mm: 4.0,
    riverDischargeM3s: d < 3 ? 80 : 15,
  }));

  const gabSeries = computeAssetRiskSeries(gaboroneCbd, stormDays, 40);
  const jwaSeries = computeAssetRiskSeries(jwaneng, stormDays, 40);

  const gabPeak = Math.max(...gabSeries.map((s) => s.compositeRisk));
  const jwaPeak = Math.max(...jwaSeries.map((s) => s.compositeRisk));

  assert.ok(gabPeak > jwaPeak, `Expected Gaborone CBD (${gabPeak}) > Jwaneng (${jwaPeak})`);
  assert.ok(gabSeries[2].floodIndex >= 75, `Expected high flood index on day 3, got ${gabSeries[2].floodIndex}`);
});

test('7-day heatwave (42 C) spikes heat index into high/critical range', () => {
  const morupule = makeAsset({
    id: 'ENG-001',
    heatSensitivity: 1.25,
    heatThresholdC: 35,
  });

  const heatDays = Array.from({ length: 7 }, (_, d) => ({
    date: `2026-01-1${d + 1}`,
    isForecast: true,
    precipMm: 0,
    tempMaxC: 42,
    et0Mm: 7.2,
    riverDischargeM3s: null,
  }));

  const series = computeAssetRiskSeries(morupule, heatDays);
  assert.ok(series[0].heatIndex >= 80, `Expected high heat index, got ${series[0].heatIndex}`);
  assert.ok(series[0].riskLevel === 'high' || series[0].riskLevel === 'critical');
});

test('ECO-008 with December climatology inputs (precip 2–5 mm/d, tmax 31–34, et0 6) ends with droughtIndex < 60', () => {
  const eco008 = makeAsset({
    id: 'ECO-008',
    name: 'Maun / Okavango Delta',
    sector: 'Ecology / Tourism',
    lat: -19.98,
    lon: 23.42,
    floodSensitivity: 1.05,
    droughtSensitivity: 1.2,
    heatSensitivity: 1.0,
    soilCapacityMm: 150,
    floodThresholdMm: 52,
    heatThresholdC: 37,
  });

  const baselineByDoy = new Map<number, BaselineDoyStats>();
  const precipPattern = [2.0, 3.5, 5.0, 2.5, 4.0, 3.0, 4.5];
  const tmaxPattern = [31, 32, 34, 33, 31.5, 32.5, 33.5];

  const days = Array.from({ length: 21 }, (_, idx) => {
    const dt = new Date(Date.UTC(2026, 11, 1 + idx));
    const date = dt.toISOString().slice(0, 10);
    baselineByDoy.set(getDayOfYear(date), {
      tempMaxMeanC: 32.3,
      tempMaxStdC: 2.5,
      precip30dMeanMm: 62.0,
      precip30dStdMm: 46.0,
    });
    return {
      date,
      isForecast: idx >= 14,
      precipMm: precipPattern[idx % precipPattern.length],
      tempMaxC: tmaxPattern[idx % tmaxPattern.length],
      et0Mm: 6.0,
      riverDischargeM3s: 12.0,
      soilMoisture: 0.16,
    };
  });

  const series = computeAssetRiskSeries(eco008, days, undefined, undefined, baselineByDoy);
  const last = series[series.length - 1];
  assert.ok(last.droughtIndex < 60, `Expected ECO-008 droughtIndex < 60, got ${last.droughtIndex}`);
  assert.ok(
    last.floodIndex < 15,
    `Okavango guard should keep light-rain + normal 12 m3/s pulse low, got ${last.floodIndex}`
  );
});

test('asset score for WAT-002 and the containing H3 res-4 cell differ by < 15 composite points on the same inputs', () => {
  const wat002 = makeAsset({
    id: 'WAT-002',
    name: 'Gaborone Dam',
    sector: 'Water / Reservoir',
    lat: -24.7167,
    lon: 25.9167,
    floodSensitivity: 1.15,
    droughtSensitivity: 1.25,
    heatSensitivity: 0.95,
    soilCapacityMm: 130,
    floodThresholdMm: 48,
    heatThresholdC: 36,
  });

  const containingH3 = latLngToCell(wat002.lat, wat002.lon, 4);
  const baselineByDoy = new Map<number, BaselineDoyStats>();

  const assetDays = Array.from({ length: 21 }, (_, idx) => {
    const dt = new Date(Date.UTC(2026, 11, 1 + idx));
    const date = dt.toISOString().slice(0, 10);
    baselineByDoy.set(getDayOfYear(date), {
      tempMaxMeanC: 31.2,
      tempMaxStdC: 2.4,
      precip30dMeanMm: 69.5,
      precip30dStdMm: 39.2,
    });
    return {
      date,
      isForecast: idx >= 14,
      precipMm: idx % 5 === 0 ? 8.0 : 1.0,
      tempMaxC: 32.5,
      et0Mm: 5.8,
      riverDischargeM3s: 2.4,
      soilMoisture: 0.14,
    };
  });

  const polyDays = assetDays.map((d) => ({
    date: d.date,
    precipMm: d.precipMm,
    tempMaxC: d.tempMaxC,
    et0Mm: d.et0Mm,
    soilMoisture: d.soilMoisture,
    dischargeM3s: d.riverDischargeM3s,
  }));

  const assetSeries = computeAssetRiskSeries(wat002, assetDays, undefined, undefined, baselineByDoy);
  const polySeries = computePolygonRiskSeries(
    {
      polygonId: containingH3,
      layer: 'h3-res4',
      regionKey: 'South-East District',
      isOkavango: false,
      baselineByDoy,
      source: 'test-parity',
      fetchedAt: '2026-12-10T00:00:00Z',
    },
    polyDays
  );

  const assetLast = assetSeries[assetSeries.length - 1];
  const polyLast = polySeries[polySeries.length - 1];
  const diff = Math.abs(assetLast.compositeRisk - polyLast.composite);
  assert.ok(
    diff < 15,
    `Expected WAT-002 (${assetLast.compositeRisk}) and H3 ${containingH3} (${polyLast.composite}) to differ by < 15 pts, got ${diff}`
  );
});

test('simulation day-0 waterStoreMm equals the seeded latest store and persists polygonResults', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-sim-seed-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;
  const dbMod = await import('../server/db.ts');
  const assets = dbMod.listAssets();
  const wat002 = assets.find((a) => a.id === 'WAT-002')!;
  const seededDate = '2026-12-09';

  dbMod.upsertObservationsAndScores(
    [
      {
        assetId: 'WAT-002',
        date: seededDate,
        isForecast: false,
        precipMm: 3.2,
        tempMaxC: 31.8,
        tempMinC: 19.0,
        et0Mm: 5.1,
        windMaxKmh: 15.0,
        riverDischargeM3s: 2.1,
        soilMoisture: 0.18,
        source: 'open-meteo-forecast+flood',
        fetchedAt: '2026-12-09T12:00:00Z',
      },
    ],
    [
      {
        assetId: 'WAT-002',
        date: seededDate,
        isForecast: false,
        waterStoreMm: 73.4,
        floodIndex: 8,
        droughtIndex: 38,
        heatIndex: 41,
        compositeRisk: 35,
        riskLevel: 'moderate',
        computedAt: '2026-12-09T12:00:00Z',
      },
    ]
  );

  const obsByAsset = dbMod.getOverviewPayload().observationsByAsset;
  const simOut = runScenarioSimulation(assets, obsByAsset, {
    name: 'Seeded Store Check',
    scope: 'portfolio',
    rainMmPerDay: 55,
    tempDeltaC: 2,
    durationDays: 3,
    horizonDays: 7,
  });

  const watDay0 = simOut.results.find((r) => r.assetId === 'WAT-002' && r.day === 0);
  assert.ok(watDay0, 'Expected WAT-002 day 0 point in simulation results');
  assert.equal(watDay0.waterStoreMm, 73.4);
  assert.ok(simOut.polygonResults.length > 0, 'Expected non-empty polygonResults');
  assert.ok(
    simOut.polygonResults.some((p) => p.layer === 'h3-res4'),
    'Expected h3-res4 rows in polygonResults'
  );
  assert.ok(
    simOut.polygonResults.some((p) => p.layer === 'catchments'),
    'Expected catchments rows in polygonResults'
  );

  const saved = dbMod.saveSimulationRun({
    id: `sim-seed-${Date.now()}`,
    name: 'Seeded Store Check',
    scope: 'portfolio',
    targetAssetId: null,
    params: {
      name: 'Seeded Store Check',
      scope: 'portfolio',
      rainMmPerDay: 55,
      tempDeltaC: 2,
      durationDays: 3,
      horizonDays: 7,
    },
    summary: simOut.summary,
    results: simOut.results,
  });
  assert.ok((saved.polygonResults?.length ?? 0) > 0, 'Expected saved run to persist polygonResults');

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore cleanup error
  }
});

test('syncAlertsFromRiskScores auto-upserts elevated alerts and auto-resolves when risk subsides', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;
  const dbMod = await import('../server/db.ts');
  const assets = dbMod.listAssets();
  const target = assets.find((a) => a.id === 'WAT-002')!;
  const today = new Date().toISOString().slice(0, 10);

  const highScores = [
    {
      assetId: target.id,
      date: today,
      isForecast: false,
      waterStoreMm: 10,
      floodIndex: 82,
      droughtIndex: 30,
      heatIndex: 25,
      compositeRisk: 78,
      riskLevel: 'critical' as const,
      computedAt: new Date().toISOString(),
    },
  ];

  const afterHigh = dbMod.syncAlertsFromRiskScores([target], highScores);
  const created = afterHigh.find((a) => a.assetId === 'WAT-002');
  assert.ok(created, 'Expected auto alert created for WAT-002');
  assert.equal(created.status, 'open');
  assert.equal(created.severity, 'critical');

  const lowScores = [
    {
      assetId: target.id,
      date: today,
      isForecast: false,
      waterStoreMm: 75,
      floodIndex: 12,
      droughtIndex: 18,
      heatIndex: 20,
      compositeRisk: 18,
      riskLevel: 'low' as const,
      computedAt: new Date().toISOString(),
    },
  ];

  const afterLow = dbMod.syncAlertsFromRiskScores([target], lowScores);
  const resolved = afterLow.find((a) => a.assetId === 'WAT-002');
  assert.ok(resolved);
  assert.equal(resolved.status, 'resolved');

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore cleanup error
  }
});
