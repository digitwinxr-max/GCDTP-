import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  checkEarthEngineHealth,
  getEarthEngineConfigSummary,
  resetEarthEngineStateForTests,
  sanitizeEarthEngineError,
} from '../server/googleEarthEngine.ts';
import {
  analyzeDynamicWorldForAoi,
  createDynamicWorldRouter,
  DynamicWorldValidationError,
  validateDynamicWorldInput,
} from '../server/googleDynamicWorld.ts';

function createChainNode(evalValue: unknown) {
  const node: Record<string, unknown> = {
    evaluate: (cb: (val: unknown, err?: string) => void) => {
      cb(evalValue);
    },
    divide: () => node,
    gt: () => node,
    area: () => node,
    add: () => node,
    addBands: () => node,
    updateMask: () => node,
    reduceRegion: () => node,
    reduce: () => node,
    rename: () => node,
    toArray: () => node,
    arrayArgmax: () => node,
    arrayGet: () => node,
    toInt: () => node,
    gte: () => node,
    mean: () => node,
    combine: () => node,
    get: () => node,
    bandNames: () => node,
    size: () => node,
    filterBounds: () => node,
    filterDate: () => node,
    limit: () => node,
    select: () => node,
    aggregate_max: () => node,
  };
  return node;
}

function createMockEe(options?: {
  authError?: string;
  initError?: string;
  imageCount?: number;
  latestTimeMs?: number | null;
  totalAoiAreaKm2?: number;
  confidentGroups?: Array<{ classCode: number; sum: number }>;
  confidenceSummary?: {
    maxProb_mean: number | null;
    maxProb_min: number | null;
    maxProb_max: number | null;
  };
}) {
  const imageCount = options?.imageCount ?? 5;
  const totalAoiAreaKm2 = options?.totalAoiAreaKm2 ?? 15.82;
  const latestTimeMs =
    options?.latestTimeMs !== undefined ? options.latestTimeMs : Date.parse('2026-12-01T08:15:00Z');
  const confidentGroups = options?.confidentGroups ?? [
    { classCode: 0, sum: 11.2 },
    { classCode: 2, sum: 1.8 },
    { classCode: 5, sum: 0.9 },
    { classCode: 7, sum: 0.42 },
  ];
  const confidenceSummary = options?.confidenceSummary ?? {
    maxProb_mean: 0.78,
    maxProb_min: 0.32,
    maxProb_max: 0.96,
  };

  let tokenSetArgs: unknown[] | null = null;
  let refresherRegistered = false;

  const ee = {
    data: {
      authenticateViaPrivateKey: (
        _key: unknown,
        onSuccess: () => void,
        onError: (err: unknown) => void
      ) => {
        if (options?.authError) {
          onError(new Error(options.authError));
          return;
        }
        onSuccess();
      },
      setAuthToken: (...args: unknown[]) => {
        tokenSetArgs = args;
        const cb = args[5];
        if (typeof cb === 'function') cb();
      },
      setAuthTokenRefresher: () => {
        refresherRegistered = true;
      },
    },
    initialize: (
      _baseUrl: unknown,
      _tileUrl: unknown,
      onSuccess: () => void,
      onError: (err: unknown) => void
    ) => {
      if (options?.initError) {
        onError(new Error(options.initError));
        return;
      }
      onSuccess();
    },
    Number: (val: number) => ({
      add: (inc: number) => createChainNode(val + inc),
    }),
    Geometry: {
      Polygon: () => createChainNode({}),
      MultiPolygon: () => createChainNode({}),
      Rectangle: () => createChainNode({}),
    },
    Algorithms: {
      If: (_cond: unknown, trueVal: unknown) => trueVal,
    },
    Reducer: {
      max: () => createChainNode({}),
      sum: () => ({ group: () => createChainNode({}) }),
      mean: () => createChainNode({}),
      minMax: () => createChainNode({}),
    },
    Image: Object.assign(
      () => createChainNode({}),
      {
        pixelArea: () => createChainNode({}),
      }
    ),
    ImageCollection: () => createChainNode(imageCount),
    Dictionary: (spec: Record<string, unknown>) => {
      if ('imageCount' in spec) {
        return createChainNode({
          imageCount,
          latestTimeMs: imageCount > 0 ? latestTimeMs : null,
          totalAoiAreaKm2,
        });
      }
      if ('confidentGroups' in spec) {
        return createChainNode({
          totalAoiAreaKm2,
          confidentGroups,
          confidenceSummary,
        });
      }
      return createChainNode(spec);
    },
  };

  return {
    ee,
    wasTokenSet: () => tokenSetArgs !== null,
    wasRefresherRegistered: () => refresherRegistered,
  };
}

test('Earth Engine config summary handles missing, invalid JSON, service-account, and Cloud Run metadata modes', () => {
  const empty = getEarthEngineConfigSummary({});
  assert.equal(empty.configured, false);
  assert.equal(empty.authMode, 'unconfigured');

  const badJson = getEarthEngineConfigSummary({
    GOOGLE_EARTH_ENGINE_PROJECT: 'demo-gee-project',
    GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON: '{bad-json',
  });
  assert.equal(badJson.configured, false);
  assert.match(badJson.reason || '', /not valid JSON/i);

  const sa = getEarthEngineConfigSummary({
    GOOGLE_EARTH_ENGINE_PROJECT: 'demo-gee-project',
    GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: 'gee-bot@demo-gee-project.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----',
    }),
  });
  assert.equal(sa.configured, true);
  assert.equal(sa.authMode, 'service-account');
  assert.equal(sa.projectId, 'demo-gee-project');

  const cloudRun = getEarthEngineConfigSummary({
    GOOGLE_CLOUD_PROJECT: 'cloud-run-gee',
    K_SERVICE: 'gcdtp-web',
  });
  assert.equal(cloudRun.configured, true);
  assert.equal(cloudRun.authMode, 'adc-metadata');
  assert.equal(cloudRun.projectId, 'cloud-run-gee');
});

test('Error sanitizer strips private keys and OAuth bearer tokens', () => {
  const leaked = new Error(
    'Auth failed for token ya29.a0AfH6SMFakeToken12345 with key -----BEGIN PRIVATE KEY-----\nSECRET_BYTES\n-----END PRIVATE KEY-----'
  );
  const clean = sanitizeEarthEngineError(leaked);
  assert.ok(!clean.includes('SECRET_BYTES'));
  assert.ok(!clean.includes('ya29.a0AfH6SMFakeToken'));
  assert.ok(clean.includes('[REDACTED_PRIVATE_KEY]'));
  assert.ok(clean.includes('[REDACTED_TOKEN]'));
});

test('checkEarthEngineHealth reports unavailable without config, authenticates via metadata server, and catches auth errors', async () => {
  resetEarthEngineStateForTests();

  const unconfigured = await checkEarthEngineHealth({ env: {}, ee: createMockEe().ee });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.status, 'unavailable');

  const mockMeta = createMockEe();
  const metaHealth = await checkEarthEngineHealth({
    ee: mockMeta.ee,
    env: {
      GOOGLE_EARTH_ENGINE_PROJECT: 'gcdtp-gee-test',
      GOOGLE_EARTH_ENGINE_USE_METADATA_SERVER: 'true',
    },
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: 'mock-token', expires_in: 3600, token_type: 'Bearer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(metaHealth.ok, true);
  assert.equal(metaHealth.status, 'authenticated');
  assert.equal(metaHealth.authMode, 'adc-metadata');
  assert.equal(mockMeta.wasTokenSet(), true);
  assert.equal(mockMeta.wasRefresherRegistered(), true);

  const failedAuthEe = createMockEe({ authError: 'invalid_grant' }).ee;
  const authFail = await checkEarthEngineHealth({
    ee: failedAuthEe,
    env: {
      GOOGLE_EARTH_ENGINE_PROJECT: 'gcdtp-gee-test',
      GOOGLE_EARTH_ENGINE_CLIENT_EMAIL: 'bot@test.iam.gserviceaccount.com',
      GOOGLE_EARTH_ENGINE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----',
    },
  });
  assert.equal(authFail.ok, false);
  assert.equal(authFail.status, 'error');
  assert.match(authFail.error || '', /invalid_grant/);
});

test('validateDynamicWorldInput enforces verified AOIs, valid bounded dates, and confidence threshold bounds', () => {
  assert.throws(
    () =>
      validateDynamicWorldInput({
        aoiId: 'does-not-exist',
        startDate: '2026-10-01',
        endDate: '2026-10-15',
      }),
    DynamicWorldValidationError
  );

  assert.throws(
    () =>
      validateDynamicWorldInput({
        aoiId: 'unconfigured-eng-001',
        startDate: '2026-10-01',
        endDate: '2026-10-15',
      }),
    /needed verified boundary/i
  );

  assert.throws(
    () =>
      validateDynamicWorldInput({
        aoiId: 'dea-wb-ked7m5wwuf',
        startDate: '2025-01-01',
        endDate: '2026-06-01',
      }),
    /exceeds/i
  );

  assert.throws(
    () =>
      validateDynamicWorldInput({
        aoiId: 'dea-wb-ked7m5wwuf',
        startDate: '2026-10-10',
        endDate: '2026-10-01',
      }),
    /on or after startDate/i
  );

  assert.throws(
    () =>
      validateDynamicWorldInput({
        aoiId: 'dea-wb-ked7m5wwuf',
        startDate: '2026-10-01',
        endDate: '2026-10-10',
        confidenceThreshold: 1.5,
      }),
    /confidenceThreshold/i
  );

  const ok = validateDynamicWorldInput({
    aoiId: 'dea-wb-ked7m5wwuf',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    confidenceThreshold: 0.6,
  });
  assert.equal(ok.aoi.id, 'dea-wb-ked7m5wwuf');
  assert.equal(ok.exclusiveEndDate, '2026-12-01');
  assert.equal(ok.days, 30);
  assert.equal(ok.confidenceThreshold, 0.6);
});

test('analyzeDynamicWorldForAoi handles no-data, insufficient-confidence, and valid 9-class responses', async () => {
  const validEnv = {
    GOOGLE_EARTH_ENGINE_PROJECT: 'gcdtp-gee-test',
    GOOGLE_EARTH_ENGINE_CLIENT_EMAIL: 'bot@test.iam.gserviceaccount.com',
    GOOGLE_EARTH_ENGINE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----',
  };

  // 1. No-data case (0 scenes)
  const noData = await analyzeDynamicWorldForAoi(
    {
      aoiId: 'dea-wb-ked7m5wwuf',
      startDate: '2026-11-01',
      endDate: '2026-11-15',
    },
    {
      skipDbUpdate: true,
      deps: { env: validEnv, ee: createMockEe({ imageCount: 0 }).ee },
    }
  );
  assert.equal(noData.status, 'no-data');
  assert.equal(noData.availableImageCount, 0);
  assert.equal(noData.confidentClassifiedAreaKm2, 0);

  // 2. Insufficient-confidence case (scenes exist, 0 km2 meets threshold)
  const lowConf = await analyzeDynamicWorldForAoi(
    {
      aoiId: 'dea-wb-ked7m5wwuf',
      startDate: '2026-11-01',
      endDate: '2026-11-15',
      confidenceThreshold: 0.9,
    },
    {
      skipDbUpdate: true,
      deps: {
        env: validEnv,
        ee: createMockEe({
          imageCount: 4,
          confidentGroups: [],
          confidenceSummary: { maxProb_mean: 0.34, maxProb_min: 0.12, maxProb_max: 0.58 },
        }).ee,
      },
    }
  );
  assert.equal(lowConf.status, 'insufficient-confidence');
  assert.equal(lowConf.availableImageCount, 4);
  assert.equal(lowConf.confidentClassifiedAreaKm2, 0);
  assert.equal(lowConf.lowConfidenceOrMaskedPct, 100);

  // 3. Valid 9-class breakdown
  const ok = await analyzeDynamicWorldForAoi(
    {
      aoiId: 'dea-wb-ked7m5wwuf',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      confidenceThreshold: 0.5,
    },
    {
      skipDbUpdate: true,
      deps: { env: validEnv, ee: createMockEe().ee },
    }
  );
  assert.equal(ok.status, 'ok');
  assert.equal(ok.classes.length, 9);
  const water = ok.classes.find((c) => c.name === 'water');
  assert.ok(water);
  assert.equal(water.areaKm2, 11.2);
  assert.equal(water.areaHa, 1120);
  assert.equal(ok.confidentClassifiedAreaKm2, 14.32);
  assert.equal(ok.lowConfidenceOrMaskedAreaKm2, 1.5);
  assert.equal(ok.latestObservationDate, '2026-12-01');
  assert.equal(ok.provenance.datasetId, 'GOOGLE/DYNAMICWORLD/V1');
  assert.equal(ok.provenance.spatialResolutionM, 10);
  assert.ok(ok.provenance.caveats.some((c) => /crop yield/i.test(c)));
});

test('POST /api/google/dynamic-world/analyse enforces RBAC and maps validation / unconfigured / success responses', async () => {
  const prevOpEmails = process.env.OPERATOR_EMAILS;
  process.env.OPERATOR_EMAILS = 'operator@digitwin.local';

  const validEnv = {
    GOOGLE_EARTH_ENGINE_PROJECT: 'gcdtp-gee-test',
    GOOGLE_EARTH_ENGINE_CLIENT_EMAIL: 'bot@test.iam.gserviceaccount.com',
    GOOGLE_EARTH_ENGINE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----',
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/google/dynamic-world',
    createDynamicWorldRouter({
      skipDbUpdate: true,
      deps: { env: validEnv, ee: createMockEe().ee },
    })
  );
  app.use(
    '/api/google/dynamic-world-unconfigured',
    createDynamicWorldRouter({
      skipDbUpdate: true,
      deps: { env: {}, ee: createMockEe().ee },
    })
  );

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Viewer blocked with 403
    const viewerRes = await fetch(`${baseUrl}/api/google/dynamic-world/analyse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aoiId: 'dea-wb-ked7m5wwuf',
        startDate: '2026-11-01',
        endDate: '2026-11-15',
      }),
    });
    assert.equal(viewerRes.status, 403);

    // Operator bad input returns 400
    const badReqRes = await fetch(`${baseUrl}/api/google/dynamic-world/analyse`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-dev-user': 'operator@digitwin.local',
      },
      body: JSON.stringify({
        aoiId: 'unconfigured-min-006',
        startDate: '2026-11-01',
        endDate: '2026-11-15',
      }),
    });
    assert.equal(badReqRes.status, 400);

    // Unconfigured server returns 503
    const unconfRes = await fetch(`${baseUrl}/api/google/dynamic-world-unconfigured/analyse`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-dev-user': 'operator@digitwin.local',
      },
      body: JSON.stringify({
        aoiId: 'dea-wb-ked7m5wwuf',
        startDate: '2026-11-01',
        endDate: '2026-11-15',
      }),
    });
    assert.equal(unconfRes.status, 503);

    // Valid operator call returns 200
    const okRes = await fetch(`${baseUrl}/api/google/dynamic-world/analyse`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-dev-user': 'operator@digitwin.local',
      },
      body: JSON.stringify({
        aoiId: 'bwa-adm2-gaborone',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      }),
    });
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as { status: string; classes: unknown[] };
    assert.equal(body.status, 'ok');
    assert.equal(body.classes.length, 9);
  } finally {
    server.close();
    if (prevOpEmails === undefined) delete process.env.OPERATOR_EMAILS;
    else process.env.OPERATOR_EMAILS = prevOpEmails;
  }
});

test('DB seeds Google connectors cleanly and activateGoogleEarthEngineConnectors updates statuses without planned fallback', async () => {
  const tmpDb = path.join(os.tmpdir(), `gcdtp-gee-test-${Date.now()}.db`);
  const prevDbPath = process.env.GCDTP_DB_PATH;
  process.env.GCDTP_DB_PATH = tmpDb;

  try {
    const dbMod = await import('../server/db.ts');
    const connMod = await import('../server/connectors.ts');
    const sources = dbMod.listDataSources();

    const googleKeys = [
      'google-earth-engine',
      'google-dynamic-world',
      'google-alphaearth',
      'google-weathernext3',
    ];
    for (const k of googleKeys) {
      const row = sources.find((s) => s.key === k);
      assert.ok(row, `Expected seeded connector ${k}`);
      assert.notEqual(row.status, 'planned');
    }

    const outcomes = await connMod.activateGoogleEarthEngineConnectors({
      ee: createMockEe({ imageCount: 3 }).ee,
      env: {
        GOOGLE_EARTH_ENGINE_PROJECT: 'gcdtp-gee-test',
        GOOGLE_EARTH_ENGINE_CLIENT_EMAIL: 'bot@test.iam.gserviceaccount.com',
        GOOGLE_EARTH_ENGINE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----',
      },
    });
    assert.equal(outcomes.length, 4);
    assert.ok(outcomes.every((o) => o.ok && o.status === 'authenticated'));

    const updated = dbMod.listDataSources();
    for (const k of googleKeys) {
      const row = updated.find((s) => s.key === k);
      assert.equal(row?.status, 'authenticated');
    }
  } finally {
    if (prevDbPath === undefined) delete process.env.GCDTP_DB_PATH;
    else process.env.GCDTP_DB_PATH = prevDbPath;
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${tmpDb}${suffix}`)) fs.unlinkSync(`${tmpDb}${suffix}`);
    }
  }
});
