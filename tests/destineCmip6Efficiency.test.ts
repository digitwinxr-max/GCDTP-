import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCmip6Caches,
  extractCmip6Projection,
  getCmip6Metrics,
  mapWithConcurrency,
  resetCmip6Metrics,
} from '../server/destineCmip6.ts';
import { API_KEY, createFakeStore, defaultConfigs } from './helpers/fakeCmip6Store.ts';

const DATA_CHUNK = /\/c\/\d+\/\d+\/\d+$/;

function dataRequests(calls: string[]): string[] {
  return calls.filter((url) => DATA_CHUNK.test(url));
}

function projectionParams(fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) {
  return {
    modelId: 'EC-Earth3-CC',
    ssp: 'ssp245',
    targetId: 'WAT-002',
    targetName: 'Gaborone',
    lat: -24.65,
    lon: 25.9,
    apiKey: API_KEY,
    fetchImpl,
    ...extra,
  };
}

test('cmip6 efficiency: the default extraction fetches only the core variables', async () => {
  clearCmip6Caches();
  resetCmip6Metrics();
  const store = createFakeStore(defaultConfigs());

  const payload = await extractCmip6Projection(projectionParams(store.fetchImpl));

  assert.deepEqual(payload.variablesExtracted, ['tas', 'pr']);
  const optionalReads = dataRequests(store.calls).filter((url) => /\/(rsds|hurs|tasmax)\//.test(url));
  assert.deepEqual(optionalReads, [], 'optional variables must not be fetched speculatively');

  const metrics = getCmip6Metrics();
  assert.equal(metrics.projectionRuns, 1);
  assert.ok(metrics.chunkFetches > 0);
  assert.ok(metrics.lastProjectionMs !== null);
  assert.deepEqual(
    payload.dataQuality.variables.map((v) => v.variable),
    ['tas', 'pr']
  );
});

test('cmip6 efficiency: optional variables cost extra reads only when requested', async () => {
  clearCmip6Caches();
  resetCmip6Metrics();
  const coreStore = createFakeStore(defaultConfigs());
  await extractCmip6Projection(projectionParams(coreStore.fetchImpl));
  const coreRequests = dataRequests(coreStore.calls).length;

  clearCmip6Caches();
  resetCmip6Metrics();
  const extendedStore = createFakeStore(defaultConfigs());
  const payload = await extractCmip6Projection(
    projectionParams(extendedStore.fetchImpl, { variables: ['rsds', 'hurs'] })
  );
  const extendedRequests = dataRequests(extendedStore.calls).length;

  assert.deepEqual(payload.variablesExtracted, ['tas', 'pr', 'rsds', 'hurs']);
  assert.ok(
    extendedRequests > coreRequests,
    `requesting optional variables must cost more reads (${coreRequests} -> ${extendedRequests})`
  );
  assert.ok(
    dataRequests(extendedStore.calls).some((url) => /\/rsds\//.test(url)),
    'rsds must be read when explicitly requested'
  );
});

test('cmip6 efficiency: unchanged chunks are served from cache across scenarios', async () => {
  clearCmip6Caches();
  resetCmip6Metrics();
  const store = createFakeStore(defaultConfigs());

  await extractCmip6Projection(projectionParams(store.fetchImpl));
  const afterFirst = store.calls.length;

  // A different scenario reuses the identical historical chunks.
  await extractCmip6Projection(projectionParams(store.fetchImpl, { ssp: 'ssp585' }));
  const secondRun = store.calls.slice(afterFirst);
  const historicalReads = dataRequests(secondRun).filter((url) => url.includes('historical'));

  assert.deepEqual(historicalReads, [], 'historical chunks must come from cache');
  assert.ok(getCmip6Metrics().chunkCacheHits > 0, 'the chunk cache must record hits');
});

test('cmip6 efficiency: the bounded scheduler respects its limit', async () => {
  let active = 0;
  let peak = 0;
  const order: number[] = [];

  const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
    active += 1;
    peak = Math.max(peak, active);
    order.push(item);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    return item * 10;
  });

  assert.equal(peak, 2, 'never more than two items may run at once');
  assert.deepEqual(results, [10, 20, 30, 40, 50], 'results keep input order');
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
});

test('cmip6 efficiency: a single-member ensemble limit still yields a valid payload', async () => {
  clearCmip6Caches();
  resetCmip6Metrics();
  const previous = process.env.DESTINE_CMIP6_ENSEMBLE_CONCURRENCY;
  process.env.DESTINE_CMIP6_ENSEMBLE_CONCURRENCY = '1';
  try {
    const { extractCmip6Ensemble } = await import('../server/destineCmip6.ts');
    const store = createFakeStore(defaultConfigs());
    const payload = await extractCmip6Ensemble({
      ssp: 'ssp245',
      targetId: 'WAT-002',
      targetName: 'Gaborone',
      lat: -24.65,
      lon: 25.9,
      apiKey: API_KEY,
      fetchImpl: store.fetchImpl,
    });
    assert.equal(payload.dataQuality.status, 'complete');
    assert.ok(payload.members.length >= 2);
    assert.ok(getCmip6Metrics().lastEnsembleMs !== null);
  } finally {
    if (previous === undefined) delete process.env.DESTINE_CMIP6_ENSEMBLE_CONCURRENCY;
    else process.env.DESTINE_CMIP6_ENSEMBLE_CONCURRENCY = previous;
  }
});
