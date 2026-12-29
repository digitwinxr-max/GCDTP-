import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Cmip6DataError,
  clearCmip6Caches,
  extractCmip6Ensemble,
  extractCmip6Projection,
} from '../server/destineCmip6.ts';
import { API_KEY, createFakeStore, defaultConfigs } from './helpers/fakeCmip6Store.ts';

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

  const payload = await extractCmip6Projection({
    ...projectionParams(store.fetchImpl),
    variables: ['rsds'],
  });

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
