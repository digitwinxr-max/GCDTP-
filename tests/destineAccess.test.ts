import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, RequestHandler, Response } from 'express';
import {
  consumeDestineRateLimit,
  destineAccess,
  getDestineBucketPolicy,
  isForcedRefresh,
  resetDestineAccessState,
} from '../server/destineAccess.ts';

const MANAGED_ENV = [
  'NODE_ENV',
  'OPERATOR_EMAILS',
  'ADMIN_EMAILS',
  'DESTINE_ACCESS_POLICY',
  'DESTINE_DEV_TRUSTED',
  'DESTINE_RATE_LIMIT_MULTIPLIER',
  'DESTINE_EDH_API_KEY',
];

function snapshotEnv(): Map<string, string | undefined> {
  return new Map(MANAGED_ENV.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot: Map<string, string | undefined>): void {
  for (const [key, value] of snapshot) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function applyEnv(vars: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function makeReq(opts: { headers?: Record<string, string>; query?: Record<string, unknown> } = {}): Request {
  const headers = new Map(
    Object.entries(opts.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  );
  return {
    header: (name: string) => headers.get(name.toLowerCase()),
    query: opts.query ?? {},
  } as unknown as Request;
}

interface FakeResponseState {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

function makeRes(): { res: Response; state: FakeResponseState } {
  const state: FakeResponseState = { statusCode: 0, headers: {}, body: null };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number) {
      state.headers[name.toLowerCase()] = String(value);
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
    // destineDeadline wires client-disconnect listeners on the response; the fake only
    // needs to accept them.
    once() {
      return res;
    },
    off() {
      return res;
    },
    writableFinished: false,
  };
  return { res: res as unknown as Response, state };
}

function runChain(handlers: RequestHandler[], req: Request, res: Response): { nextCalled: boolean } {
  for (const handler of handlers) {
    let advanced = false;
    handler(req, res, () => {
      advanced = true;
    });
    if (!advanced) return { nextCalled: false };
  }
  return { nextCalled: true };
}

const IAP_VIEWER = { 'x-goog-authenticated-user-email': 'accounts.google.com:viewer@example.com' };
const IAP_OPERATOR = { 'x-goog-authenticated-user-email': 'accounts.google.com:operator@digitwin.local' };
const IAP_ADMIN = { 'x-goog-authenticated-user-email': 'accounts.google.com:admin@digitwin.local' };

test('extraction endpoints reject anonymous callers in production', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: undefined,
      DESTINE_RATE_LIMIT_MULTIPLIER: undefined,
    });
    resetDestineAccessState();

    const { res, state } = makeRes();
    const outcome = runChain(destineAccess('sector'), makeReq(), res);
    assert.equal(outcome.nextCalled, false, 'anonymous extraction must not reach the handler');
    assert.equal(state.statusCode, 401);
    assert.equal((state.body as { code?: string }).code, 'DESTINE_AUTH_REQUIRED');

    const viewer = makeRes();
    const viewerOutcome = runChain(destineAccess('sector'), makeReq({ headers: IAP_VIEWER }), viewer.res);
    assert.equal(viewerOutcome.nextCalled, true, 'authenticated viewer keeps normal access');
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('discovery endpoints stay reachable for every identity, including production anonymous', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: undefined,
    });
    resetDestineAccessState();

    for (const bucket of ['status', 'capabilities', 'catalog'] as const) {
      const { res } = makeRes();
      const outcome = runChain(destineAccess(bucket), makeReq(), res);
      assert.equal(outcome.nextCalled, true, `${bucket} must remain reachable`);
    }
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('local development keeps anonymous access to extraction endpoints', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({ NODE_ENV: 'development', DESTINE_ACCESS_POLICY: undefined, DESTINE_DEV_TRUSTED: undefined });
    resetDestineAccessState();

    const { res } = makeRes();
    const outcome = runChain(destineAccess('cmip6-extract'), makeReq(), res);
    assert.equal(outcome.nextCalled, true);
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('forced refresh requires the operator or admin role', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: undefined,
      DESTINE_DEV_TRUSTED: undefined,
    });

    // Viewer attempting refresh=1 on an extraction endpoint.
    resetDestineAccessState();
    const viewer = makeRes();
    const viewerOutcome = runChain(
      destineAccess('grid'),
      makeReq({ headers: IAP_VIEWER, query: { refresh: '1' } }),
      viewer.res
    );
    assert.equal(viewerOutcome.nextCalled, false);
    assert.equal(viewer.state.statusCode, 403);
    assert.equal((viewer.state.body as { code?: string }).code, 'DESTINE_REFRESH_FORBIDDEN');

    // Viewer attempting refresh=true on a discovery endpoint is also refused.
    const viewerDiscovery = makeRes();
    const viewerDiscoveryOutcome = runChain(
      destineAccess('status'),
      makeReq({ headers: IAP_VIEWER, query: { refresh: 'true' } }),
      viewerDiscovery.res
    );
    assert.equal(viewerDiscoveryOutcome.nextCalled, false);
    assert.equal(viewerDiscovery.state.statusCode, 403);

    // Operator and admin are allowed through.
    resetDestineAccessState();
    const operator = makeRes();
    assert.equal(
      runChain(destineAccess('grid'), makeReq({ headers: IAP_OPERATOR, query: { refresh: '1' } }), operator.res)
        .nextCalled,
      true
    );

    resetDestineAccessState();
    const admin = makeRes();
    assert.equal(
      runChain(destineAccess('status'), makeReq({ headers: IAP_ADMIN, query: { refresh: '1' } }), admin.res)
        .nextCalled,
      true
    );

    // A plain (non-refresh) request from a viewer is unaffected.
    resetDestineAccessState();
    const plain = makeRes();
    assert.equal(
      runChain(destineAccess('grid'), makeReq({ headers: IAP_VIEWER, query: {} }), plain.res).nextCalled,
      true
    );
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('forced refresh stays available in local development', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({ NODE_ENV: 'development', DESTINE_ACCESS_POLICY: undefined, DESTINE_DEV_TRUSTED: undefined });
    resetDestineAccessState();

    const { res } = makeRes();
    const outcome = runChain(destineAccess('grid'), makeReq({ query: { refresh: '1' } }), res);
    assert.equal(outcome.nextCalled, true);
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('rate limits are enforced per bucket with Retry-After, and buckets are independent', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: undefined,
      DESTINE_RATE_LIMIT_MULTIPLIER: undefined,
    });
    resetDestineAccessState();

    const limit = getDestineBucketPolicy('sector').max;
    assert.equal(limit, 6);

    const handlers = destineAccess('sector');
    for (let i = 0; i < limit; i++) {
      const { res } = makeRes();
      assert.equal(
        runChain(handlers, makeReq({ headers: IAP_VIEWER }), res).nextCalled,
        true,
        `request ${i + 1} within quota must pass`
      );
    }

    const blocked = makeRes();
    const blockedOutcome = runChain(handlers, makeReq({ headers: IAP_VIEWER }), blocked.res);
    assert.equal(blockedOutcome.nextCalled, false);
    assert.equal(blocked.state.statusCode, 429);
    assert.equal((blocked.state.body as { code?: string }).code, 'DESTINE_RATE_LIMITED');
    assert.ok(Number(blocked.state.headers['retry-after']) >= 1, 'Retry-After header must be present');
    assert.equal(blocked.state.headers['x-ratelimit-remaining'], '0');

    // A different bucket keeps its own quota.
    const otherBucket = makeRes();
    assert.equal(
      runChain(destineAccess('climate'), makeReq({ headers: IAP_VIEWER }), otherBucket.res).nextCalled,
      true
    );
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('rate limits are isolated per identity', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: undefined,
      DESTINE_RATE_LIMIT_MULTIPLIER: undefined,
    });
    resetDestineAccessState();

    const limit = getDestineBucketPolicy('terrain').max;
    for (let i = 0; i < limit; i++) {
      const { res } = makeRes();
      runChain(destineAccess('terrain'), makeReq({ headers: IAP_VIEWER }), res);
    }

    const exhausted = makeRes();
    assert.equal(
      runChain(destineAccess('terrain'), makeReq({ headers: IAP_VIEWER }), exhausted.res).nextCalled,
      false
    );

    const otherIdentity = makeRes();
    assert.equal(
      runChain(destineAccess('terrain'), makeReq({ headers: IAP_OPERATOR }), otherIdentity.res).nextCalled,
      true,
      'a second identity must have its own quota'
    );
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('sliding window releases quota after the window elapses', () => {
  resetDestineAccessState();
  const windowMs = 60_000;
  const start = 1_000_000;

  assert.equal(consumeDestineRateLimit('window:test', 2, windowMs, start).allowed, true);
  assert.equal(consumeDestineRateLimit('window:test', 2, windowMs, start + 1_000).allowed, true);

  const blocked = consumeDestineRateLimit('window:test', 2, windowMs, start + 2_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 58 && blocked.retryAfterSec <= 60, `unexpected retryAfterSec ${blocked.retryAfterSec}`);

  // After the window, the two earliest hits expire and the caller is allowed again.
  assert.equal(consumeDestineRateLimit('window:test', 2, windowMs, start + windowMs + 1).allowed, true);
  resetDestineAccessState();
});

test('access policy kill switch disables authentication and rate limiting', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_ACCESS_POLICY: 'off',
    });
    resetDestineAccessState();

    const handlers = destineAccess('sector');
    for (let i = 0; i < 12; i++) {
      const { res } = makeRes();
      assert.equal(
        runChain(handlers, makeReq({ query: { refresh: '1' } }), res).nextCalled,
        true,
        `call ${i + 1} must bypass the policy when disabled`
      );
    }
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('rate limit multiplier scales configured quotas', async () => {
  const snapshot = snapshotEnv();
  try {
    applyEnv({ DESTINE_RATE_LIMIT_MULTIPLIER: '0.5', DESTINE_ACCESS_POLICY: undefined });
    assert.equal(getDestineBucketPolicy('sector').max, 3);
    assert.equal(getDestineBucketPolicy('catalog').max, 30);
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});

test('forced-refresh detection accepts only 1 and true', () => {
  assert.equal(isForcedRefresh(makeReq({ query: { refresh: '1' } })), true);
  assert.equal(isForcedRefresh(makeReq({ query: { refresh: 'true' } })), true);
  assert.equal(isForcedRefresh(makeReq({ query: { refresh: ['1'] } })), true);
  assert.equal(isForcedRefresh(makeReq({ query: { refresh: '0' } })), false);
  assert.equal(isForcedRefresh(makeReq({ query: {} })), false);
});

test('access rejections never echo the Earth Data Hub credential', async () => {
  const snapshot = snapshotEnv();
  const secret = 'edh_key_audit_secret_value_0123456789';
  try {
    applyEnv({
      NODE_ENV: 'production',
      OPERATOR_EMAILS: 'operator@digitwin.local',
      ADMIN_EMAILS: 'admin@digitwin.local',
      DESTINE_EDH_API_KEY: secret,
      DESTINE_ACCESS_POLICY: undefined,
      DESTINE_RATE_LIMIT_MULTIPLIER: undefined,
    });
    resetDestineAccessState();

    const unauthorized = makeRes();
    runChain(destineAccess('climate'), makeReq(), unauthorized.res);

    const forbidden = makeRes();
    runChain(
      destineAccess('climate'),
      makeReq({ headers: IAP_VIEWER, query: { refresh: '1' } }),
      forbidden.res
    );

    const limit = getDestineBucketPolicy('terrain').max;
    for (let i = 0; i < limit; i++) {
      runChain(destineAccess('terrain'), makeReq({ headers: IAP_VIEWER }), makeRes().res);
    }
    const throttled = makeRes();
    runChain(destineAccess('terrain'), makeReq({ headers: IAP_VIEWER }), throttled.res);

    const serialized = JSON.stringify([
      unauthorized.state.body,
      forbidden.state.body,
      throttled.state.body,
      unauthorized.state.headers,
      forbidden.state.headers,
      throttled.state.headers,
    ]);
    assert.equal(serialized.includes(secret), false, 'responses must not contain the EDH key');
    assert.equal(serialized.includes('edh_key_'), false, 'responses must not contain EDH key fragments');
    assert.equal(unauthorized.state.statusCode, 401);
    assert.equal(forbidden.state.statusCode, 403);
    assert.equal(throttled.state.statusCode, 429);
  } finally {
    restoreEnv(snapshot);
    resetDestineAccessState();
  }
});
