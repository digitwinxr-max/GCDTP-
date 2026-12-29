import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  Cmip6DataError,
  clearCmip6Caches,
  extractCmip6Ensemble,
  extractCmip6Projection,
} from '../server/destineCmip6.ts';

const API_KEY = 'fixture-key-for-cmip6-tests';
const LATS = [-24.65, -24.0, -23.5];
const LONS = [25.9, 26.6, 27.3];
const HIST_YEARS = [1995, 1996, 1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004];
const SCEN_YEARS = [2030, 2050, 2060, 2090];

interface VarConfig {
  units?: string;
  value?: number;
  status?: number;
}

interface StoreConfig {
  vars: Record<string, VarConfig>;
  metaStatus?: number;
  years: number[];
  ssps: string[];
}

interface FakeStore {
  fetchImpl: typeof fetch;
  calls: string[];
}

function bloscFloat32Chunk(values: number[]): Buffer {
  const nbytes = values.length * 4;
  const header = Buffer.alloc(16);
  header[2] = 0x02; // memcpyed block
  header[3] = 4; // typesize
  header.writeUInt32LE(nbytes, 4);
  header.writeUInt32LE(nbytes, 8);
  header.writeUInt32LE(nbytes, 12);
  const payload = Buffer.alloc(nbytes);
  values.forEach((value, index) => payload.writeFloatLE(value, index * 4));
  return Buffer.concat([header, payload]);
}

function zstdFloat64(values: number[]): Response {
  const buf = zlib.zstdCompressSync(Buffer.from(new Float64Array(values).buffer));
  return new Response(new Uint8Array(buf), { status: 200 });
}

function zstdInt64(values: number[]): Response {
  const buf = zlib.zstdCompressSync(Buffer.from(new BigInt64Array(values.map((v) => BigInt(v))).buffer));
  return new Response(new Uint8Array(buf), { status: 200 });
}

function zstdText(text: string): Response {
  return new Response(new Uint8Array(zlib.zstdCompressSync(Buffer.from(text))), { status: 200 });
}

const ORIGIN_MS = Date.UTC(1850, 0, 1);

function dayOffsetForYear(year: number): number {
  return Math.round((Date.UTC(year, 0, 1) - ORIGIN_MS) / 86400000);
}

function createFakeStore(configs: { historical: StoreConfig; scenario: StoreConfig }): FakeStore {
  const calls: string[] = [];

  const storeFor = (itemId: string): StoreConfig | null => {
    if (itemId.includes('historical')) return configs.historical;
    if (itemId.includes('ScenarioMIP')) return configs.scenario;
    return null;
  };

  const zarrJsonFor = (config: StoreConfig, isScenario: boolean): Response => {
    const metadata: Record<string, unknown> = {
      lat: { node_type: 'array', shape: [LATS.length], data_type: 'float64' },
      lon: { node_type: 'array', shape: [LONS.length], data_type: 'float64' },
      time: {
        node_type: 'array',
        shape: [config.years.length],
        data_type: 'int64',
        attributes: { units: 'days since 1850-01-01', calendar: 'gregorian' },
      },
    };
    for (const [name, varConfig] of Object.entries(config.vars)) {
      const shape = isScenario
        ? [config.ssps.length, config.years.length, LATS.length, LONS.length]
        : [config.years.length, LATS.length, LONS.length];
      const chunkShape = isScenario
        ? [1, config.years.length, LATS.length, LONS.length]
        : [config.years.length, LATS.length, LONS.length];
      metadata[name] = {
        node_type: 'array',
        shape,
        data_type: 'float32',
        chunk_grid: { configuration: { chunk_shape: chunkShape } },
        attributes: { units: varConfig.units },
      };
    }
    if (isScenario) {
      metadata.experiment_id = { node_type: 'array', shape: [1], data_type: 'string' };
    }
    return new Response(JSON.stringify({ consolidated_metadata: { metadata } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const match = /\/cmip6\/([^/]+)-v0\.zarr\/(.*)$/.exec(url);
    if (!match) return new Response('not found', { status: 404 });
    const itemId = match[1];
    const rest = match[2];
    const config = storeFor(itemId);
    if (!config) return new Response('not found', { status: 404 });
    if (config.metaStatus) return new Response('denied', { status: config.metaStatus });

    const isScenario = itemId.includes('ScenarioMIP');

    if (rest === 'zarr.json') return zarrJsonFor(config, isScenario);
    if (rest === 'lat/c/0') return zstdFloat64(LATS);
    if (rest === 'lon/c/0') return zstdFloat64(LONS);
    if (rest === 'time/c/0') return zstdInt64(config.years.map(dayOffsetForYear));
    if (rest === 'experiment_id/c/0') return zstdText(config.ssps.join('\n'));

    const segments = rest.split('/');
    const varName = segments[0];
    const varConfig = config.vars[varName];
    if (!varConfig) return new Response('missing variable', { status: 404 });
    if (varConfig.status) return new Response('upstream failure', { status: varConfig.status });

    const value = varConfig.value ?? 0;
    const cells = LATS.length * LONS.length;
    const values = new Array<number>(config.years.length * cells).fill(value);
    return new Response(new Uint8Array(bloscFloat32Chunk(values)), { status: 200 });
  };

  return { fetchImpl, calls };
}

function defaultConfigs(overrides: {
  historical?: Partial<Record<string, VarConfig>>;
  scenario?: Partial<Record<string, VarConfig>>;
  historicalMetaStatus?: number;
  scenarioMetaStatus?: number;
} = {}) {
  const vars = (extra: Partial<Record<string, VarConfig>>): Record<string, VarConfig> => {
    const base: Record<string, VarConfig> = {
      tas: { units: 'K', value: 292 },
      pr: { units: 'kg m-2 s-1', value: 1.2e-5 },
      rsds: { units: 'W m-2', value: 220 },
      hurs: { units: '%', value: 54 },
    };
    // Per-variable overrides merge onto the defaults so units are preserved unless the
    // test deliberately changes them.
    for (const [name, override] of Object.entries(extra)) {
      base[name] = { ...(base[name] ?? {}), ...override };
    }
    return base;
  };
  return {
    historical: {
      vars: vars(overrides.historical ?? {}),
      years: HIST_YEARS,
      ssps: [],
      metaStatus: overrides.historicalMetaStatus,
    },
    scenario: {
      vars: vars(overrides.scenario ?? {}),
      years: SCEN_YEARS,
      ssps: ['ssp126', 'ssp245', 'ssp370', 'ssp585'],
      metaStatus: overrides.scenarioMetaStatus,
    },
  };
}

function projectionParams(fetchImpl: typeof fetch) {
  return {
    modelId: 'EC-Earth3-CC',
    ssp: 'ssp245',
    targetId: 'WAT-002',
    targetName: 'Gaborone',
    lat: -24.65,
    lon: 25.9,
    apiKey: API_KEY,
    fetchImpl,
  };
}

test('cmip6: a complete extraction reports complete data quality', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs());

  const payload = await extractCmip6Projection(projectionParams(store.fetchImpl));

  assert.equal(payload.dataQuality.status, 'complete');
  assert.equal(payload.dataQuality.coreVariablesComplete, true);
  assert.deepEqual(payload.dataQuality.issues, []);
  const tas = payload.dataQuality.variables.find((v) => v.variable === 'tas');
  assert.ok(tas);
  assert.equal(tas.complete, true);
  assert.equal(tas.failedChunks, 0);
  assert.ok(tas.loadedChunks > 0);
  assert.ok(tas.yearsRetrieved > 0);
  assert.ok(payload.historicalPeriod.meanTasC !== null);
  assert.ok(payload.futurePeriods.some((p) => p.meanTasC !== null));
});

test('cmip6: failed core chunks never become a successful-looking extraction', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ scenario: { pr: { status: 500 } } }));

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'unavailable');
      assert.equal(error.code, 'CMIP6_EXTRACTION_INCOMPLETE');
      return true;
    }
  );
});

test('cmip6: entitlement failures are distinguished from transient unavailability', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ historical: { pr: { status: 403 } } }));

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'entitlement');
      return true;
    }
  );
});

test('cmip6: mismatched declared units are rejected as invalid data', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ scenario: { pr: { units: 'mm day-1' } } }));

  const prRequests = () =>
    store.calls.filter((url) => url.includes('ScenarioMIP') && url.includes('/pr/c/'));
  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'invalid');
      return true;
    }
  );
  assert.deepEqual(prRequests(), [], 'unit-invalid variables must not be downloaded');
});

test('cmip6: out-of-range physics values are rejected rather than averaged', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ historical: { tas: { value: 9999 } } }));

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'invalid');
      return true;
    }
  );
});

test('cmip6: an optional variable failure downgrades the result to partial', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ scenario: { rsds: { status: 500 } } }));

  const payload = await extractCmip6Projection(projectionParams(store.fetchImpl));

  assert.equal(payload.dataQuality.status, 'partial');
  assert.equal(payload.dataQuality.coreVariablesComplete, true);
  assert.ok(payload.dataQuality.issues.some((issue) => issue.startsWith('rsds:')));
  const rsds = payload.dataQuality.variables.find((v) => v.variable === 'rsds');
  assert.ok(rsds);
  assert.equal(rsds.complete, false);
  assert.ok(rsds.failedChunks > 0);
});

test('cmip6: malformed chunk payloads are recorded as decode failures', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs());
  const withBrokenChunk: typeof fetch = async (input, init) => {
    if (/\/pr\/c\/.*/.test(String(input)) && String(input).includes('ScenarioMIP')) {
      return new Response(new Uint8Array(Buffer.from('truncated')), { status: 200 });
    }
    return store.fetchImpl(input, init);
  };

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(withBrokenChunk)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'invalid');
      return true;
    }
  );
});

test('cmip6: a locked dataset is not re-probed on later requests', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs({ scenarioMetaStatus: 403 }));

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.kind, 'entitlement');
      return true;
    }
  );
  const afterFirst = store.calls.length;

  await assert.rejects(
    () => extractCmip6Projection(projectionParams(store.fetchImpl)),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.code, 'CMIP6_STORE_UNAVAILABLE_CACHED');
      return true;
    }
  );
  assert.equal(store.calls.length, afterFirst, 'locked datasets must not be requested again');
});

test('cmip6: the ensemble excludes failed members and reports them', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs());
  const failingModel: typeof fetch = async (input, init) => {
    if (String(input).includes('NCC-NorESM2-MM')) {
      return new Response('denied', { status: 403 });
    }
    return store.fetchImpl(input, init);
  };

  const payload = await extractCmip6Ensemble({
    ssp: 'ssp245',
    targetId: 'WAT-002',
    targetName: 'Gaborone',
    lat: -24.65,
    lon: 25.9,
    apiKey: API_KEY,
    fetchImpl: failingModel,
  });

  assert.equal(payload.dataQuality.status, 'partial');
  assert.equal(payload.rejectedMembers.length, 1);
  assert.equal(payload.rejectedMembers[0].modelId, 'NCC-NorESM2-MM');
  assert.equal(payload.rejectedMembers[0].kind, 'entitlement');
  assert.ok(!payload.members.some((m) => m.modelId === 'NCC-NorESM2-MM'));
  assert.equal(payload.dataQuality.validMembers, payload.members.length);
  assert.ok(payload.ensembleSummary.midCenturyTempDeltaMeanC !== null);
});

test('cmip6: an ensemble with no valid member fails instead of returning an empty average', async () => {
  clearCmip6Caches();
  const store = createFakeStore(defaultConfigs());
  const allLocked: typeof fetch = async () => new Response('denied', { status: 403 });

  await assert.rejects(
    () =>
      extractCmip6Ensemble({
        ssp: 'ssp245',
        targetId: 'WAT-002',
        targetName: 'Gaborone',
        lat: -24.65,
        lon: 25.9,
        apiKey: API_KEY,
        fetchImpl: allLocked,
      }),
    (error: unknown) => {
      assert.ok(error instanceof Cmip6DataError);
      assert.equal(error.code, 'CMIP6_ENSEMBLE_EMPTY');
      assert.equal(error.kind, 'entitlement');
      return true;
    }
  );
  assert.ok(store.calls.length >= 0);
});
