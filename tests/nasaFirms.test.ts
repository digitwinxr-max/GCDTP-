import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { FireHotspotRecord } from '../src/types/gcdtp';
import {
  filterFireHotspots,
  formatFireConfidenceLabel,
  formatSatelliteName,
  normalizeFireConfidence as normalizeClientConfidence,
} from '../src/globe/fires';

// Use an isolated temporary SQLite database pre-seeded with the legacy 9-column fire_hotspots schema
// before importing server/db so we also exercise backward-compatible migration.
const TMP_DB_PATH = path.join(
  os.tmpdir(),
  `gcdtp-firms-test-${process.pid}-${Date.now()}.db`
);
process.env.GCDTP_DB_PATH = TMP_DB_PATH;
delete process.env.DATABASE_URL;

{
  const legacyDb = new DatabaseSync(TMP_DB_PATH);
  legacyDb.exec(`
    CREATE TABLE fire_hotspots (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      title TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      detectedAt TEXT NOT NULL,
      confidence TEXT,
      frp REAL,
      fetchedAt TEXT NOT NULL
    );
    INSERT INTO fire_hotspots (id, provider, title, lat, lon, detectedAt, confidence, frp, fetchedAt)
    VALUES ('legacy-eonet-1', 'nasa-eonet', 'Legacy event', -20.5, 23.1, '2026-12-10T10:00:00Z', null, null, '2026-12-10T12:00:00Z');
  `);
  legacyDb.close();
}

const FAKE_FIRMS_KEY = 'deadbeef0123456789abcdef01234567';
const FAKE_ION_TOKEN = 'test-cesium-ion-token-placeholder-0001';
const BWA_BBOX: [number, number, number, number] = [19.999, -26.9029, 29.3737, -17.7782];

test.after(() => {
  for (const suffix of ['', '-shm', '-wal']) {
    const p = `${TMP_DB_PATH}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // Ignore cleanup errors on temp files
      }
    }
  }
});

test('parseFirmsCsvRows: parses VIIRS headers, pads 2-digit acq_time, and preserves missing fields as null', async () => {
  const { parseFirmsCsvRows } = await import('../server/nasaFirms');
  const csv = [
    'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight',
    '-24.65432,25.91234,332.45,0.39,0.36,2026-12-15,24,N20,VIIRS,n,2.0NRT,291.12,4.82,N',
    '-19.98765,23.42111,,,,2026-12-15,1345,N20,VIIRS,h,2.0NRT,,,D',
  ].join('\n');

  const parsed = parseFirmsCsvRows(csv, {
    source: 'VIIRS_NOAA20_NRT',
    fetchedAt: '2026-12-16T00:00:00Z',
    bbox: BWA_BBOX,
    areaTag: 'botswana',
  });

  assert.equal(parsed.invalidResponseReason, null);
  assert.equal(parsed.retrieved, 2);
  assert.equal(parsed.accepted, 2);
  assert.equal(parsed.rejected, 0);

  const first = parsed.rows[0];
  assert.equal(first.provider, 'nasa-firms-viirs');
  assert.equal(first.source, 'VIIRS_NOAA20_NRT');
  assert.equal(first.satellite, 'N20');
  assert.equal(first.instrument, 'VIIRS');
  assert.equal(first.acqDate, '2026-12-15');
  assert.equal(first.acqTime, '0024');
  assert.equal(first.detectedAt, '2026-12-15T00:24:00Z');
  assert.equal(first.brightness, 332.45);
  assert.equal(first.brightness2, 291.12);
  assert.equal(first.scan, 0.39);
  assert.equal(first.track, 0.36);
  assert.equal(first.frp, 4.82);
  assert.equal(first.confidence, 'n');
  assert.equal(first.daynight, 'N');
  assert.equal(first.areaTag, 'botswana');

  const second = parsed.rows[1];
  assert.equal(second.brightness, null);
  assert.equal(second.brightness2, null);
  assert.equal(second.scan, null);
  assert.equal(second.track, null);
  assert.equal(second.frp, null);
  assert.equal(second.detectedAt, '2026-12-15T13:45:00Z');
});

test('parseFirmsCsvRows: parses MODIS headers and numeric confidence', async () => {
  const { parseFirmsCsvRows } = await import('../server/nasaFirms');
  const csv = [
    'latitude,longitude,brightness,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_t31,frp,daynight',
    '-21.17000,27.51000,321.5,1.2,1.1,2026-12-15,905,Aqua,MODIS,58,6.1NRT,295.4,12.7,D',
  ].join('\n');

  const parsed = parseFirmsCsvRows(csv, {
    source: 'MODIS_NRT',
    fetchedAt: '2026-12-16T00:00:00Z',
    bbox: BWA_BBOX,
  });

  assert.equal(parsed.accepted, 1);
  assert.equal(parsed.rows[0].provider, 'nasa-firms-modis');
  assert.equal(parsed.rows[0].brightness, 321.5);
  assert.equal(parsed.rows[0].brightness2, 295.4);
  assert.equal(parsed.rows[0].confidence, '58');
  assert.equal(parsed.rows[0].satellite, 'Aqua');
  assert.equal(parsed.rows[0].acqTime, '0905');
});

test('parseFirmsCsvRows: rejects malformed rows, out-of-bbox rows, invalid MAP_KEY, HTML, empty, and missing headers', async () => {
  const { parseFirmsCsvRows } = await import('../server/nasaFirms');

  assert.ok(
    parseFirmsCsvRows('', { source: 'VIIRS_SNPP_NRT', fetchedAt: '2026-12-16T00:00:00Z' })
      .invalidResponseReason
  );
  assert.ok(
    parseFirmsCsvRows('Invalid MAP_KEY.', {
      source: 'VIIRS_SNPP_NRT',
      fetchedAt: '2026-12-16T00:00:00Z',
    }).invalidResponseReason
  );
  assert.ok(
    parseFirmsCsvRows('<html><body>Error</body></html>', {
      source: 'VIIRS_SNPP_NRT',
      fetchedAt: '2026-12-16T00:00:00Z',
    }).invalidResponseReason
  );
  assert.ok(
    parseFirmsCsvRows('foo,bar,baz\n1,2,3', {
      source: 'VIIRS_SNPP_NRT',
      fetchedAt: '2026-12-16T00:00:00Z',
    }).invalidResponseReason
  );

  // Header-only valid response (0 detections)
  const emptyValid = parseFirmsCsvRows(
    'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n',
    { source: 'VIIRS_SNPP_NRT', fetchedAt: '2026-12-16T00:00:00Z', bbox: BWA_BBOX }
  );
  assert.equal(emptyValid.invalidResponseReason, null);
  assert.equal(emptyValid.retrieved, 0);
  assert.equal(emptyValid.accepted, 0);

  const mixed = [
    'latitude,longitude,acq_date,acq_time,satellite,instrument,confidence,version',
    '95.0,25.0,2026-12-15,0100,N20,VIIRS,n,2.0NRT', // invalid lat
    '-10.0,25.0,2026-12-15,0100,N20,VIIRS,n,2.0NRT', // outside bbox
    '-24.0,25.0,2026-99-99,0100,N20,VIIRS,n,2.0NRT', // invalid date
    '-24.0,25.0,2026-12-15,2560,N20,VIIRS,n,2.0NRT', // invalid time
    '-24.0,25.0,2026-12-15,12ab,N20,VIIRS,n,2.0NRT', // non-digit time
    '-24.0,25.0,2026-12-15,0100,N20,VIIRS,n,2.0NRT', // valid
    '-24.0,25.0,2026-12-15,0100,N20,VIIRS,n,2.0NRT', // duplicate in batch
  ].join('\n');

  const res = parseFirmsCsvRows(mixed, {
    source: 'VIIRS_NOAA20_NRT',
    fetchedAt: '2026-12-16T00:00:00Z',
    bbox: BWA_BBOX,
  });
  assert.equal(res.retrieved, 7);
  assert.equal(res.accepted, 1);
  assert.equal(res.rejected, 6);
  assert.equal(res.rejectionReasons.invalid_coordinates, 1);
  assert.equal(res.rejectionReasons.outside_bbox, 1);
  assert.equal(res.rejectionReasons.invalid_acq_date, 1);
  assert.equal(res.rejectionReasons.invalid_acq_time, 2);
  assert.equal(res.rejectionReasons.duplicate_in_batch, 1);
});

test('buildDeterministicFireId: stable for identical rows, distinct across satellite or product', async () => {
  const { buildDeterministicFireId } = await import('../server/nasaFirms');
  const base = {
    source: 'VIIRS_NOAA20_NRT',
    satellite: 'N20',
    instrument: 'VIIRS',
    acqDate: '2026-12-15',
    acqTime: '0024',
    lat: -24.65432,
    lon: 25.91234,
    version: '2.0NRT',
  };
  const id1 = buildDeterministicFireId(base);
  const id2 = buildDeterministicFireId({ ...base, lat: -24.65432001 });
  const idDiffSat = buildDeterministicFireId({ ...base, satellite: 'N21' });
  const idDiffProd = buildDeterministicFireId({ ...base, source: 'VIIRS_NOAA21_NRT' });

  assert.equal(id1, id2);
  assert.match(id1, /^firms-[0-9a-f]{24}$/);
  assert.notEqual(id1, idDiffSat);
  assert.notEqual(id1, idDiffProd);
});

test('sanitizeFirmsError: strips raw 32-hex key, MAP_KEY query, /area/csv/ path, and encoded key', async () => {
  const { sanitizeFirmsError } = await import('../server/nasaFirms');
  const customKey = 'custom+key/with=special123';
  const rawMsg = `Fetch failed for https://firms.modaps.eosdis.nasa.gov/api/area/csv/${FAKE_FIRMS_KEY}/MODIS_NRT/1,2,3,4/2?MAP_KEY=${encodeURIComponent(
    customKey
  )} token=${FAKE_FIRMS_KEY} raw=${customKey}`;
  const cleaned = sanitizeFirmsError(new Error(rawMsg), customKey);

  assert.ok(!cleaned.includes(FAKE_FIRMS_KEY));
  assert.ok(!cleaned.includes(customKey));
  assert.ok(!cleaned.includes(encodeURIComponent(customKey)));
  assert.ok(cleaned.includes('[REDACTED]'));
});

test('clampFirmsDayRange: clamps out-of-range values and falls back on non-numeric', async () => {
  const { clampFirmsDayRange } = await import('../server/nasaFirms');
  assert.equal(clampFirmsDayRange(0), 1);
  assert.equal(clampFirmsDayRange(-5), 1);
  assert.equal(clampFirmsDayRange(10), 5);
  assert.equal(clampFirmsDayRange(3.4), 3);
  assert.equal(clampFirmsDayRange('abc'), 2);
  assert.equal(clampFirmsDayRange(undefined), 2);
});

test('checkFirmsKeyStatus: handles unconfigured, valid JSON, Invalid MAP_KEY, and HTTP 500', async () => {
  const { checkFirmsKeyStatus, clearFirmsCaches } = await import('../server/nasaFirms');
  clearFirmsCaches();

  const unconf = await checkFirmsKeyStatus({ apiKey: '' });
  assert.equal(unconf.status, 'unconfigured');
  assert.equal(unconf.valid, false);

  const okRes = await checkFirmsKeyStatus({
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          transaction_limit: 5000,
          current_transactions: 12,
          transaction_interval: '10 minutes',
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(okRes.status, 'connected');
  assert.equal(okRes.valid, true);
  assert.equal(okRes.transactionLimit, 5000);
  assert.equal(okRes.currentTransactions, 12);
  assert.equal(okRes.transactionInterval, '10 minutes');

  const badRes = await checkFirmsKeyStatus({
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () => new Response('Invalid MAP_KEY.', { status: 200 })) as typeof fetch,
  });
  assert.equal(badRes.status, 'auth-failed');
  assert.equal(badRes.valid, false);

  const errRes = await checkFirmsKeyStatus({
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () => new Response('Server error', { status: 500 })) as typeof fetch,
  });
  assert.equal(errRes.status, 'unavailable');
  assert.equal(errRes.valid, false);
});

test('verifyCesiumIonServices: handles unconfigured, 401 auth-failed, and 200 connected without leaking accessToken', async () => {
  const { verifyCesiumIonServices } = await import('../server/connectors');

  const unconf = await verifyCesiumIonServices({ token: '', persist: false });
  assert.equal(unconf.hasToken, false);
  assert.equal(unconf.status, 'unavailable');
  assert.equal(unconf.auth.status, 'unconfigured');

  const unauth = await verifyCesiumIonServices({
    token: FAKE_ION_TOKEN,
    persist: false,
    fetchImpl: (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
  });
  assert.equal(unauth.status, 'auth-failed');
  assert.equal(unauth.auth.status, 'auth-failed');
  assert.equal(unauth.terrain.status, 'auth-failed');

  const secretEndpointToken = 'super-secret-endpoint-access-token-xyz';
  const ok = await verifyCesiumIonServices({
    token: FAKE_ION_TOKEN,
    persist: false,
    fetchImpl: (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/v1/assets?')) {
        return new Response(JSON.stringify({ items: [{ id: 1 }, { id: 2 }, { id: 96188 }] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          type: 'TERRAIN',
          url: 'https://assets.ion.cesium.com/1/',
          accessToken: secretEndpointToken,
          attributions: [{ html: '<span>© Cesium — Upgrade for commercial use.</span>' }],
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(ok.status, 'connected');
  assert.equal(ok.accountAssetCount, 3);
  assert.equal(ok.terrain.status, 'connected');
  assert.equal(ok.imagery.status, 'connected');
  assert.ok(ok.commercialNotice && ok.commercialNotice.includes('non-commercial'));
  const serialized = JSON.stringify(ok);
  assert.ok(!serialized.includes(secretEndpointToken));
  assert.ok(!serialized.includes(FAKE_ION_TOKEN));
  assert.ok(!serialized.includes('accessToken'));
});

test('SQLite migration, idempotent upsertFireHotspots, and ingestFirmsHotspots failure preservation', async () => {
  const { getDbAdapter } = await import('../server/db');
  const { ingestFirmsHotspots } = await import('../server/nasaFirms');

  const db = getDbAdapter();
  await db.init();

  // Verify legacy row survived and new columns were added
  const initial = await db.listFireHotspots();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].id, 'legacy-eonet-1');

  const viirsCsv = [
    'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight',
    '-22.50000,26.10000,330.1,0.4,0.4,2026-12-15,1200,N20,VIIRS,n,2.0NRT,290.0,6.5,D',
    '-22.60000,26.20000,340.2,0.4,0.4,2026-12-15,1205,N20,VIIRS,h,2.0NRT,292.0,14.2,D',
  ].join('\n');

  const mockOkFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('mapkey_status')) {
      return new Response(
        JSON.stringify({
          transaction_limit: 5000,
          current_transactions: 1,
          transaction_interval: '10 minutes',
        }),
        { status: 200 }
      );
    }
    return new Response(viirsCsv, { status: 200 });
  }) as typeof fetch;

  const firstRun = await ingestFirmsHotspots({
    areaId: 'botswana',
    products: ['VIIRS_NOAA20_NRT'],
    dayRange: 2,
    deps: { apiKey: FAKE_FIRMS_KEY, fetchImpl: mockOkFetch },
  });
  assert.equal(firstRun.ok, true);
  assert.equal(firstRun.inserted, 2);
  assert.equal(firstRun.updated, 0);
  assert.equal(firstRun.totalStored, 3); // 1 legacy + 2 new

  // Second identical run creates zero duplicates
  const secondRun = await ingestFirmsHotspots({
    areaId: 'botswana',
    products: ['VIIRS_NOAA20_NRT'],
    dayRange: 2,
    deps: { apiKey: FAKE_FIRMS_KEY, fetchImpl: mockOkFetch },
  });
  assert.equal(secondRun.ok, true);
  assert.equal(secondRun.inserted, 0);
  assert.equal(secondRun.updated, 2);
  assert.equal(secondRun.totalStored, 3);

  // Upstream failure preserves all 3 previously stored rows
  const failedRun = await ingestFirmsHotspots({
    areaId: 'botswana',
    products: ['VIIRS_NOAA20_NRT'],
    dayRange: 2,
    deps: {
      apiKey: FAKE_FIRMS_KEY,
      fetchImpl: (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('mapkey_status')) {
          return new Response(
            JSON.stringify({ transaction_limit: 5000, current_transactions: 3 }),
            { status: 200 }
          );
        }
        return new Response('Upstream error', { status: 503 });
      }) as typeof fetch,
    },
  });
  assert.equal(failedRun.ok, false);
  assert.equal(failedRun.totalStored, 3);
  assert.equal((await db.listFireHotspots()).length, 3);
});

test('client fire helpers: normalizeFireConfidence and filterFireHotspots', () => {
  assert.equal(normalizeClientConfidence('h'), 'high');
  assert.equal(normalizeClientConfidence('N'), 'nominal');
  assert.equal(normalizeClientConfidence('low'), 'low');
  assert.equal(normalizeClientConfidence('85'), 'high');
  assert.equal(normalizeClientConfidence('55'), 'nominal');
  assert.equal(normalizeClientConfidence('10'), 'low');
  assert.equal(normalizeClientConfidence(null), 'unknown');
  assert.equal(formatFireConfidenceLabel('58'), 'Nominal (58%)');
  assert.equal(formatSatelliteName('N20'), 'NOAA-20 (N20)');

  const nowMs = Date.parse('2026-12-16T12:00:00Z');
  const rows: FireHotspotRecord[] = [
    {
      id: 'f1',
      provider: 'nasa-firms-viirs',
      source: 'VIIRS_NOAA20_NRT',
      title: 'A',
      lat: -24.1,
      lon: 25.1,
      detectedAt: '2026-12-16T06:00:00Z',
      confidence: 'h',
      frp: 10,
      fetchedAt: '2026-12-16T10:00:00Z',
    },
    {
      id: 'f2',
      provider: 'nasa-firms-modis',
      source: 'MODIS_NRT',
      title: 'B',
      lat: -24.2,
      lon: 25.2,
      detectedAt: '2026-12-14T18:00:00Z',
      confidence: '50',
      frp: 5,
      fetchedAt: '2026-12-16T10:00:00Z',
    },
    {
      id: 'f3',
      provider: 'nasa-eonet',
      source: null,
      title: 'C',
      lat: -24.3,
      lon: 25.3,
      detectedAt: '2026-12-01T00:00:00Z',
      confidence: null,
      frp: null,
      fetchedAt: '2026-12-16T10:00:00Z',
    },
  ];

  assert.equal(
    filterFireHotspots(rows, { period: '24h', source: 'all', confidence: 'all' }, nowMs).length,
    1
  );
  assert.equal(
    filterFireHotspots(rows, { period: '48h', source: 'all', confidence: 'all' }, nowMs).length,
    2
  );
  assert.equal(
    filterFireHotspots(rows, { period: 'all', source: 'MODIS_NRT', confidence: 'nominal' }, nowMs)
      .map((r) => r.id)
      .join(','),
    'f2'
  );
  assert.equal(
    filterFireHotspots(rows, { period: 'all', source: 'nasa-eonet', confidence: 'all' }, nowMs)
      .map((r) => r.id)
      .join(','),
    'f3'
  );
});

test('FIRMS WMS proxy validation, error redaction, rate-limit handling, and availability parsing', async () => {
  const {
    checkFirmsKeyStatus,
    clearFirmsCaches,
    fetchFirmsDataAvailability,
    proxyFirmsWmsGetMap,
    sanitizeFirmsError,
    validateFirmsWmsQuery,
  } = await import('../server/nasaFirms');
  clearFirmsCaches();

  const wmsLeak = sanitizeFirmsError(
    'Failed https://firms.modaps.eosdis.nasa.gov/mapserver/wms/fires/my-secret-short-key/ and /api/data_availability/csv/another-secret/all'
  );
  assert.ok(!wmsLeak.includes('my-secret-short-key'));
  assert.ok(!wmsLeak.includes('another-secret'));

  const badLayer = validateFirmsWmsQuery({
    LAYERS: '../etc/passwd',
    BBOX: '19,-27,29,-17',
    WIDTH: '256',
    HEIGHT: '256',
  });
  assert.equal(badLayer.ok, false);

  const badBbox = validateFirmsWmsQuery({
    LAYERS: 'fires_viirs_noaa20_24',
    BBOX: '29,-27,19,-17',
    WIDTH: '256',
    HEIGHT: '256',
  });
  assert.equal(badBbox.ok, false);

  const goodQuery = validateFirmsWmsQuery({
    SERVICE: 'WMS',
    REQUEST: 'GetMap',
    VERSION: '1.1.1',
    LAYERS: 'fires_viirs_noaa20_24',
    FORMAT: 'image/png',
    SRS: 'EPSG:4326',
    WIDTH: '256',
    HEIGHT: '256',
    BBOX: '19.9,-27.0,29.5,-17.7',
  });
  assert.equal(goodQuery.ok, true);
  if (!goodQuery.ok) return;

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const okTile = await proxyFirmsWmsGetMap(goodQuery.params, {
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      assert.ok(url.startsWith('https://firms.modaps.eosdis.nasa.gov/mapserver/wms/fires/'));
      return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch,
  });
  assert.equal(okTile.ok, true);

  const nonPng = await proxyFirmsWmsGetMap(goodQuery.params, {
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () =>
      new Response('<ServiceException>err</ServiceException>', {
        status: 200,
        headers: { 'content-type': 'application/xml' },
      })) as typeof fetch,
  });
  assert.equal(nonPng.ok, false);
  if (!nonPng.ok) assert.equal(nonPng.status, 502);

  const rateLimited = await checkFirmsKeyStatus({
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () =>
      new Response(
        'MAP_KEY is invalid or your have exceeded your transaction/time limit. Please try again later.',
        { status: 403 }
      )) as typeof fetch,
  });
  assert.equal(rateLimited.status, 'unavailable');
  assert.match(rateLimited.error ?? '', /transaction limit/i);

  const avail = await fetchFirmsDataAvailability({
    apiKey: FAKE_FIRMS_KEY,
    fetchImpl: (async () =>
      new Response(
        'data_id,min_date,max_date\nVIIRS_NOAA20_NRT,2026-10-01,2026-12-16\nVIIRS_SNPP_NRT,2026-10-01,2026-11-02\n',
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(avail.length, 2);
  assert.equal(avail[0].dataId, 'VIIRS_NOAA20_NRT');
  assert.equal(avail[1].maxDate, '2026-11-02');
});
