import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Response } from 'express';
import { destineAccess } from '../server/destineAccess.ts';
import {
  DestineRequestError,
  destineRequestManager,
  resetDestineRequestManager,
} from '../server/destineRequestManager.ts';
import {
  sendDestineOrInternalError,
  sendDestineRouteError,
} from '../server/destineRouteErrors.ts';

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
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      return res;
    },
  };
  return { res: res as unknown as Response, state };
}

test('route errors: an upstream Retry-After is sent back unchanged', () => {
  const { res, state } = makeRes();
  sendDestineRouteError(
    res,
    new DestineRequestError('rate-limit', 'DestinE upstream rate limit (HTTP 429).', {
      status: 429,
      host: 'api.earthdatahub.destine.eu',
      retryAfterSec: 42,
    })
  );

  assert.equal(state.statusCode, 429);
  assert.equal(state.headers['retry-after'], '42', 'a valid upstream value is never replaced');
  const body = state.body as { code: string; retryAfterSec: number };
  assert.equal(body.code, 'DESTINE_UPSTREAM_RATE_LIMITED');
  assert.equal(body.retryAfterSec, 42);
});

test('route errors: a missing Retry-After falls back to the live host cooldown', async () => {
  resetDestineRequestManager({ maxRetries: 0 });
  await destineRequestManager.request(
    'https://cooling.example.test/chunk',
    {},
    (async () => new Response('slow down', { status: 429, headers: { 'retry-after': '9' } })) as typeof fetch,
    5_000
  );

  const { res, state } = makeRes();
  sendDestineRouteError(
    res,
    new DestineRequestError('rate-limit', 'DestinE upstream rate limit (HTTP 429).', {
      status: 429,
      host: 'cooling.example.test',
      retryAfterSec: null,
    })
  );

  assert.equal(state.statusCode, 429);
  assert.equal(state.headers['retry-after'], '9', 'the active cooldown answers when to retry');
  resetDestineRequestManager();
});

test('route errors: no Retry-After is invented when nothing is known', () => {
  const { res, state } = makeRes();
  sendDestineRouteError(
    res,
    new DestineRequestError('rate-limit', 'DestinE upstream rate limit (HTTP 429).', {
      status: 429,
      host: null,
      retryAfterSec: null,
    })
  );

  assert.equal(state.statusCode, 429);
  assert.equal(state.headers['retry-after'], undefined, 'no fixed fallback window is invented');
});

test('route errors: timeouts, deadlines, cancellation and a full queue map consistently', () => {
  const cases: Array<{ error: DestineRequestError; status: number; code?: string }> = [
    { error: new DestineRequestError('timeout', 'Destination timed out.'), status: 504, code: 'DESTINE_TIMEOUT' },
    { error: new DestineRequestError('deadline', 'Deadline exceeded.'), status: 504, code: 'DESTINE_TIMEOUT' },
    { error: new DestineRequestError('aborted', 'Aborted.'), status: 499, code: 'DESTINE_ABORTED' },
    { error: new DestineRequestError('queue-full', 'Queue full.'), status: 503, code: 'DESTINE_QUEUE_FULL' },
  ];

  for (const item of cases) {
    const { res, state } = makeRes();
    sendDestineRouteError(res, item.error);
    assert.equal(state.statusCode, item.status, `${item.error.kind} maps to ${item.status}`);
    const body = state.body as { code?: string };
    assert.equal(body.code, item.code);
  }

  const { res: queueRes, state: queueState } = makeRes();
  sendDestineRouteError(queueRes, new DestineRequestError('queue-full', 'Queue full.'));
  assert.equal(queueState.headers['retry-after'], '5', 'a full queue advertises a retry window');
});

test('route errors: a generic failure stays 502 and a missing key stays 503', () => {
  const generic = makeRes();
  sendDestineRouteError(generic.res, new Error('DestinE chunk decode failed'));
  assert.equal(generic.state.statusCode, 502);

  const unconfigured = makeRes();
  sendDestineRouteError(unconfigured.res, new Error('DestinE API key not configured'));
  assert.equal(unconfigured.state.statusCode, 503);
});

async function withStatusRoute(
  error: unknown,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.get('/api/destine/status', ...destineAccess('status'), (_req, res) => {
    sendDestineOrInternalError(res, error);
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('/api/destine/status: rate limit, timeout and cancellation map to HTTP', async () => {
  await withStatusRoute(
    new DestineRequestError('rate-limit', 'DestinE upstream rate limit (HTTP 429).', {
      status: 429,
      host: 'api.earthdatahub.destine.eu',
      retryAfterSec: 7,
    }),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/destine/status`);
      assert.equal(res.status, 429);
      assert.equal(res.headers.get('retry-after'), '7');
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'DESTINE_UPSTREAM_RATE_LIMITED');
    }
  );

  await withStatusRoute(new DestineRequestError('timeout', 'DestinE request timed out.'), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/destine/status`);
    assert.equal(res.status, 504);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'DESTINE_TIMEOUT');
  });

  await withStatusRoute(new DestineRequestError('aborted', 'Aborted by client.'), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/destine/status`);
    assert.equal(res.status, 499);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'DESTINE_ABORTED');
  });
});

test('/api/destine/status keeps the access middleware in front of the handler', async () => {
  const app = express();
  let handlerRan = false;
  app.get('/api/destine/status', ...destineAccess('status'), (_req, res) => {
    handlerRan = true;
    res.json({ ok: true });
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/destine/status`, {
      headers: { 'x-dev-user': 'someone@digitwin.local' },
    });
    assert.equal(res.status, 200);
    assert.ok(handlerRan, 'the access middleware must let the handler run in dev');
    assert.ok(res.headers.get('x-ratelimit-limit'), 'the rate-limit policy still applies');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('/api/destine/status in server.ts uses the shared error mapper', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const routeStart = source.indexOf("app.get('/api/destine/status'");
  assert.ok(routeStart > 0, 'the status route must exist');
  const routeEnd = source.indexOf("app.get('/api/destine/climate'", routeStart);
  const routeBody = source.slice(routeStart, routeEnd > 0 ? routeEnd : routeStart + 2000);
  assert.match(routeBody, /catch \(err\) \{[\s\S]*?return sendDestineOrInternalError\(res, err\);/);
});

test('internal errors: a database failure on the status route is 500, not 502', async () => {
  const dbError = new Error('SQLITE_CORRUPT: database disk image is malformed');

  const direct = makeRes();
  sendDestineOrInternalError(direct.res, dbError);
  assert.equal(direct.state.statusCode, 500);
  assert.equal((direct.state.body as { code: string }).code, 'DESTINE_INTERNAL_ERROR');

  await withStatusRoute(dbError, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/destine/status`);
    assert.equal(res.status, 500);
    const body = (await res.json()) as { code: string; error: string };
    assert.equal(body.code, 'DESTINE_INTERNAL_ERROR');
    assert.doesNotMatch(body.error, /SQLITE_CORRUPT/, 'internal details stay out of the response');
  });
});

test('internal errors: a database message mentioning a DestinE table is still internal', () => {
  const { res, state } = makeRes();
  sendDestineOrInternalError(res, new Error('SQLITE_ERROR: no such table: destine_status_cache'));
  assert.equal(state.statusCode, 500);
  assert.equal((state.body as { code: string }).code, 'DESTINE_INTERNAL_ERROR');
});

test('internal errors: DestinE configuration and upstream failures keep the shared mapping', async () => {
  const unconfigured = makeRes();
  sendDestineOrInternalError(unconfigured.res, new Error('DESTINE_EDH_API_KEY is not configured on the server.'));
  assert.equal(unconfigured.state.statusCode, 503);

  const upstream = makeRes();
  sendDestineOrInternalError(
    upstream.res,
    new Error('DestinE ERA5-Land coordinate fetch returned HTTP 500.')
  );
  assert.equal(upstream.state.statusCode, 502);

  await withStatusRoute(
    new DestineRequestError('rate-limit', 'DestinE upstream rate limit (HTTP 429).', {
      status: 429,
      host: 'api.earthdatahub.destine.eu',
      retryAfterSec: 11,
    }),
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/destine/status`);
      assert.equal(res.status, 429, 'typed DestinE errors are untouched by the internal branch');
      assert.equal(res.headers.get('retry-after'), '11');
    }
  );
});
