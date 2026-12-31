import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('SQLite persistence: 16 seeded assets, idempotent observations, sensitivity edit, and simulation persistence', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-db-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const assets = dbMod.listAssets();
  assert.equal(assets.length, 16, 'Expected exactly 16 seeded Botswana/SADC assets');
  assert.ok(assets.every((a) => typeof a.coordApprox === 'boolean'), 'All assets expose boolean coordApprox');
  // ENG-002 is marked approximate pending reconciliation of a ~5.6 km offset.
  const verifiedExactIds = new Set(['ENG-003', 'REG-NAM-001', 'REG-ZAF-001']);
  assert.ok(
    assets.filter((a) => verifiedExactIds.has(a.id)).every((a) => a.coordApprox === false),
    'Verified facility/scheme points must not be flagged approx'
  );
  assert.ok(
    assets.filter((a) => !verifiedExactIds.has(a.id)).every((a) => a.coordApprox === true),
    'Zone/centroid assets and ENG-002 (pending reconciliation) remain flagged approx'
  );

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

test('Sprint 5: data_sources registry and spatial asset_links computation with hard AOI and OSM links', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-sprint5-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const lineageMod = await import('../server/lineage');

  await dbMod.getDbAdapter().init();
  const sources = await dbMod.getDbAdapter().listDataSources();
  assert.ok(sources.length >= 12, `Expected >=12 seeded data_sources, got ${sources.length}`);

  await dbMod.getDbAdapter().upsertAssetFootprint({
    assetId: 'ENG-001',
    source: 'osm',
    osmId: 'way/262751381',
    geometry: {
      type: 'Polygon',
      coordinates: [[[27.04, -22.52], [27.05, -22.52], [27.05, -22.51], [27.04, -22.52]]],
    },
    fetchedAt: new Date().toISOString(),
  });

  const links = await lineageMod.computeAssetLinks();
  assert.equal(links.length, 16);

  const wat2 = links.find((l) => l.assetId === 'WAT-002');
  const wat4 = links.find((l) => l.assetId === 'WAT-004');
  const urb3 = links.find((l) => l.assetId === 'URB-003');
  const eng1 = links.find((l) => l.assetId === 'ENG-001');
  const eco8 = links.find((l) => l.assetId === 'ECO-008');

  assert.equal(wat2?.aoiId, 'dea-wb-ked7m5wwuf');
  assert.equal(wat2?.aoiStatus, 'verified');
  assert.equal(wat4?.aoiId, 'hydrosheds-notwane-catchment');
  assert.equal(wat4?.aoiStatus, 'verified');
  assert.equal(urb3?.aoiId, 'bwa-adm2-gaborone');
  assert.equal(urb3?.aoiStatus, 'verified');
  assert.equal(eng1?.aoiStatus, 'osm-unofficial');
  assert.equal(eng1?.aoiId, 'way/262751381');
  assert.equal(eco8?.aoiStatus, 'pending');
  assert.ok(wat2?.h3Res4 && wat2?.catchmentId && wat2?.adm1Id);

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore
  }
});

test('Phase A: zero planned data_sources, eo_scenes & fire_hotspots persistence, and meta.sourceStates', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-phasea-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const adapter = dbMod.getDbAdapter();
  await adapter.init();

  const rawDb = dbMod.getDb();
  // Simulate a legacy row stuck in 'planned' status before re-seeding
  rawDb.prepare("UPDATE data_sources SET status = 'planned' WHERE key = 'pc-sentinel2'").run();
  await adapter.close();
  await adapter.init();

  const sources = await adapter.listDataSources();
  assert.ok(sources.length >= 13, `Expected >=13 data_sources, got ${sources.length}`);
  assert.ok(
    sources.every((s) => s.status !== 'planned' && s.mode !== 'planned'),
    'No data source may remain in planned status or mode'
  );
  assert.ok(sources.some((s) => s.key === 'models-3d'), 'Expected models-3d data source');

  await adapter.upsertEoScenes([
    {
      id: 'S2A_MSIL2A_TEST_SCENE',
      aoiId: 'bwa-adm2-gaborone',
      provider: 'pc-sentinel2',
      datetime: '2026-12-08T08:15:00Z',
      cloudCover: 4.2,
      bbox: [25.7, -25.1, 26.2, -24.5],
      fetchedAt: '2026-12-10T10:00:00Z',
    },
  ]);
  const scenes = await adapter.listEoScenes('bwa-adm2-gaborone');
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].id, 'S2A_MSIL2A_TEST_SCENE');

  await adapter.replaceFireHotspots([
    {
      id: 'eonet-test-1',
      provider: 'nasa-eonet',
      title: 'Test Botswana Bushfire',
      lat: -20.1,
      lon: 24.5,
      detectedAt: '2026-12-10T09:00:00Z',
      confidence: 'eonet-open-event',
      frp: null,
      fetchedAt: '2026-12-10T10:00:00Z',
    },
  ]);
  const fires = await adapter.listFireHotspots();
  assert.equal(fires.length, 1);

  const overview = await adapter.getOverviewPayload();
  assert.equal(overview.fireHotspots?.length, 1);
  assert.ok(overview.meta?.sourceStates['pc-sentinel2']);
  assert.equal(
    Object.values(overview.meta?.sourceStates || {}).filter((st) => st === 'planned').length,
    0
  );

  // Zero-fire live state test
  await adapter.replaceFireHotspots([]);
  assert.equal((await adapter.listFireHotspots()).length, 0);

  await adapter.close();
  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore
  }
});

test('Phase B: models_3d CRUD and models-3d data_sources recordCount sync', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-phaseb-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const adapter = dbMod.getDbAdapter();
  await adapter.init();

  const nowIso = new Date().toISOString();
  const inserted = await adapter.insertModel3D({
    id: 'mdl-test-001',
    name: 'Gaborone Spillway Mesh',
    assetId: 'WAT-002',
    format: 'glb',
    filePath: 'mdl-test-001-spillway.glb',
    fileSizeBytes: 12345,
    lon: 25.9167,
    lat: -24.7167,
    heightOffsetM: 12.5,
    headingDeg: 45,
    pitchDeg: 0,
    rollDeg: 0,
    scale: 1.5,
    accuracyClass: 'approximate',
    sourceNote: 'UAV photogrammetry test sample',
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  assert.equal(inserted.id, 'mdl-test-001');

  const list = await adapter.listModels3D();
  assert.equal(list.length, 1);
  assert.equal(list[0].headingDeg, 45);

  const srcAfterInsert = (await adapter.listDataSources()).find((s) => s.key === 'models-3d');
  assert.equal(srcAfterInsert?.recordCount, 1);

  const updated = await adapter.updateModel3D('mdl-test-001', {
    headingDeg: 110,
    scale: 2.2,
    accuracyClass: 'survey-grade',
  });
  assert.equal(updated?.headingDeg, 110);
  assert.equal(updated?.scale, 2.2);
  assert.equal(updated?.accuracyClass, 'survey-grade');

  const deleted = await adapter.deleteModel3D('mdl-test-001');
  assert.equal(deleted?.id, 'mdl-test-001');
  assert.equal((await adapter.listModels3D()).length, 0);

  const srcAfterDelete = (await adapter.listDataSources()).find((s) => s.key === 'models-3d');
  assert.equal(srcAfterDelete?.recordCount, 0);

  await adapter.close();
  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore
  }
});

test('Open-Meteo unavailable feed recovery & EO source full-asset coverage', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-om-eo-test-${Date.now()}.db`);
  process.env.GCDTP_DB_PATH = tmpDb;

  const dbMod = await import('../server/db');
  const ingestMod = await import('../server/ingest');
  const adapter = dbMod.getDbAdapter();
  await adapter.init();

  const sources = await adapter.listDataSources();
  const s2 = sources.find((s) => s.key === 'pc-sentinel2');
  const wofs = sources.find((s) => s.key === 'dea-wofs');
  assert.equal(s2?.feedsAssets.length, 16, 'pc-sentinel2 should cover all 16 assets');
  assert.equal(wofs?.feedsAssets.length, 16, 'dea-wofs should cover all 16 assets');

  // Even if a recent ingest run marked polygon-risk live, unavailable Open-Meteo Flood must trigger auto-ingest
  const nowIso = new Date().toISOString();
  await adapter.insertIngestRun(
    'partial',
    { 'open-meteo-forecast': 'live', 'polygon-risk': 'live', 'open-meteo-flood': 'unavailable' },
    220,
    null,
    nowIso,
    nowIso
  );
  await adapter.updateDataSourceState('open-meteo-forecast', { status: 'live', recordCount: 220 });
  await adapter.updateDataSourceState('open-meteo-era5', { status: 'live', recordCount: 3660 });
  await adapter.updateDataSourceState('polygon-risk', { status: 'live', recordCount: 10604 });
  await adapter.updateDataSourceState('open-meteo-flood', { status: 'unavailable', recordCount: 0 });

  assert.equal(
    await ingestMod.shouldAutoIngest(),
    true,
    'shouldAutoIngest must return true when open-meteo-flood is unavailable'
  );

  await adapter.updateDataSourceState('open-meteo-flood', { status: 'live', recordCount: 220 });
  assert.equal(
    await ingestMod.shouldAutoIngest(),
    false,
    'shouldAutoIngest should return false once all required Open-Meteo feeds are live and fresh'
  );

  await adapter.close();
  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore
  }
});


