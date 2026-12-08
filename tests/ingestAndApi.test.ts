import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('SQLite persistence: 10 seeded assets, idempotent observations, sensitivity edit, and simulation persistence', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-db-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const assets = dbMod.listAssets();
  assert.equal(assets.length, 10, 'Expected exactly 10 seeded Botswana/SADC assets');
  assert.ok(assets.every((a) => a.coordApprox === true), 'All seeded coordinates flagged approx');

  const now = new Date().toISOString();
  const sampleRows = [
    {
      assetId: 'WAT-002',
      date: '2026-12-07',
      isForecast: false,
      precipMm: 14.2,
      tempMaxC: 31.4,
      tempMinC: 19.1,
      et0Mm: 5.2,
      windMaxKmh: 16.4,
      riverDischargeM3s: 3.1,
      source: 'open-meteo-forecast+flood',
      fetchedAt: now,
    },
    {
      assetId: 'WAT-002',
      date: '2026-12-08',
      isForecast: false,
      precipMm: 22.8,
      tempMaxC: 29.8,
      tempMinC: 18.7,
      et0Mm: 4.5,
      windMaxKmh: 18.0,
      riverDischargeM3s: 4.8,
      source: 'open-meteo-forecast+flood',
      fetchedAt: now,
    },
  ];

  // Upsert twice to verify idempotency (no duplicate rows)
  dbMod.upsertObservationsAndScores(sampleRows, []);
  dbMod.upsertObservationsAndScores(sampleRows, []);
  const stored = dbMod.listObservations('WAT-002');
  assert.equal(stored.length, 2, 'Expected idempotent upsert to keep exactly 2 rows');

  // Sensitivity update persistence
  const updated = dbMod.updateAssetSensitivity('URB-003', { floodSensitivity: 1.55 });
  assert.ok(updated);
  assert.equal(updated.floodSensitivity, 1.55);

  // Simulation run persistence
  const runId = `sim-test-${Date.now()}`;
  const saved = dbMod.saveSimulationRun({
    id: runId,
    name: 'Test Flood Run',
    scope: 'portfolio',
    targetAssetId: null,
    params: {
      name: 'Test Flood Run',
      scope: 'portfolio',
      rainMmPerDay: 55,
      tempDeltaC: 0,
      durationDays: 3,
      horizonDays: 7,
    },
    summary: {
      peakCompositeRisk: 83,
      peakAssetId: 'URB-003',
      peakAssetName: 'Gaborone CBD',
      highRiskAssetCount: 3,
    },
    results: [
      {
        assetId: 'URB-003',
        assetName: 'Gaborone CBD',
        sector: 'Urban / District',
        day: 1,
        date: '2026-12-08',
        waterStoreMm: 78,
        floodIndex: 82,
        droughtIndex: 15,
        heatIndex: 28,
        compositeRisk: 83,
        riskLevel: 'critical',
      },
    ],
  });
  assert.equal(saved.id, runId);
  const runs = dbMod.listSimulationRuns(10);
  assert.ok(runs.some((r) => r.id === runId));

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore cleanup errors
  }
});

test('Phase 10 geo files (<1MB), H3 res<=5 (>=300 hexes), <=100 batching, and polygon_risk DB persistence', async () => {
  const geoDir = path.resolve(process.cwd(), 'public', 'geo');
  const expectedFiles = [
    'botswana-adm1.geojson',
    'botswana-adm2.geojson',
    'catchments-hydrobasins.geojson',
    'rivers-hydrorivers.geojson',
    'asset-footprints.geojson',
    'h3-botswana-res4.geojson',
    'h3-botswana-res5.geojson',
  ];

  for (const file of expectedFiles) {
    const full = path.join(geoDir, file);
    assert.ok(fs.existsSync(full), `Missing static geo file ${file}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size < 1024 * 1024, `${file} exceeds 1 MB (${stat.size} bytes)`);
  }

  const res4 = JSON.parse(fs.readFileSync(path.join(geoDir, 'h3-botswana-res4.geojson'), 'utf8'));
  const res5 = JSON.parse(fs.readFileSync(path.join(geoDir, 'h3-botswana-res5.geojson'), 'utf8'));
  assert.ok(res4.features.length >= 300, `Expected >=300 res4 hexes, got ${res4.features.length}`);
  assert.ok(
    res4.features.every((f: { properties: { res: number } }) => f.properties.res <= 5),
    'H3 resolution must never exceed 5'
  );
  assert.ok(
    res5.features.every((f: { properties: { res: number } }) => f.properties.res <= 5),
    'H3 resolution must never exceed 5'
  );

  const ingestMod = await import('../server/ingest');
  const batches = ingestMod.chunkArray(Array.from({ length: 333 }, (_, i) => i), 90);
  assert.ok(batches.length === 4);
  assert.ok(batches.every((b) => b.length <= 100), 'Every Open-Meteo batch must be <= 100 locations');

  const tmpDb = path.join(os.tmpdir(), `gcdtp-poly-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;
  const dbMod = await import('../server/db');
  const riskMod = await import('../server/riskEngine');

  const baselineByDoy = new Map([[180, { tempMaxMeanC: 24.5, tempMaxStdC: 2.2, precip30dMeanMm: 8, precip30dStdMm: 10 }]]);
  const computed = riskMod.computePolygonRiskSeries(
    {
      polygonId: '8496c15ffffffff',
      layer: 'h3-res4',
      regionKey: 'Central',
      subAreaKm2: 800,
      isOkavango: false,
      baselineByDoy,
      source: 'open-meteo-forecast+era5-baseline',
      fetchedAt: '2026-06-29T10:00:00Z',
    },
    [
      { date: '2026-06-29', precipMm: 0, tempMaxC: 31.2, et0Mm: 4.1, soilMoisture: 0.14, dischargeM3s: 1.2 },
    ]
  );
  assert.equal(computed.length, 1);
  assert.ok(computed[0].drought > 0 && computed[0].drought < 100, `Expected calibrated drought (not flat 100), got ${computed[0].drought}`);
  assert.equal(computed[0].anomalyC, 6.7);

  dbMod.upsertPolygonRisks(computed);
  dbMod.upsertPolygonRisks(computed);
  const stored = dbMod.listPolygonRisks('h3-res4', '2026-06-29');
  assert.ok(stored.some((r) => r.polygonId === '8496c15ffffffff' && r.anomalyC === 6.7));

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore
  }
});

