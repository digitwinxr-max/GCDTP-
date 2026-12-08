import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computeAssetRiskSeries } from '../server/riskEngine';
import type { TwinAsset } from '../src/types/gcdtp';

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

test('30-day dry spell drains water store and raises drought index monotonically', () => {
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
  assert.ok(series[0].waterStoreMm > series[14].waterStoreMm);
  assert.equal(series[29].waterStoreMm, 0);
  assert.ok(series[29].droughtIndex > series[0].droughtIndex);
  assert.ok(series[29].droughtIndex >= 80, `Expected high drought index, got ${series[29].droughtIndex}`);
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

test('syncAlertsFromRiskScores auto-upserts elevated alerts and auto-resolves when risk subsides', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;
  const dbMod = await import('../server/db');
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
