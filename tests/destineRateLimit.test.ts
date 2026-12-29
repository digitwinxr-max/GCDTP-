import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DestineRequestError,
  DestineRequestManager,
  resetDestineRequestManager,
} from '../server/destineRequestManager.ts';
import { fetchWithTimeout, getDestineRequestMetrics } from '../server/destineEdh.ts';

function jsonResponse(body = 'ok', status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 1000; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

interface Clock {
  t: number;
}

function fakeDeps(clock: Clock) {
  return {
    now: () => clock.t,
    sleep: async (ms: number) => {
      clock.t += ms;
    },
    random: () => 0,
  };
}

test('rate limit: other waiters pause for the host cooldown instead of stampeding', async () => {
  const clock: Clock = { t: 0 };
  const sleeps: Array<{ ms: number; resolve: () => void }> = [];
  const manager = new DestineRequestManager(
    { maxRetries: 1, initialRetryDelayMs: 0 },
    {
      now: () => clock.t,
      sleep: (ms: number) =>
        new Promise<void>((resolve) => {
          sleeps.push({ ms, resolve });
        }),
      random: () => 0,
    }
  );
  const calls: string[] = [];
  let releaseLimited: () => void = () => undefined;
  const limitedGate = new Promise<void>((resolve) => {
    releaseLimited = resolve;
  });

  const impl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/limited')) {
      await limitedGate;
      return jsonResponse('slow down', 429, { 'retry-after': '2' });
    }
    return jsonResponse();
  };

  const limited = manager.request('https://host.test/limited', {}, impl, 10_000);
  await waitFor(() => calls.length === 1, 'limited request dispatched');

  releaseLimited();
  await waitFor(() => sleeps.length === 1, 'the rate-limited request backs off');

  const other = manager.request('https://host.test/other', {}, impl, 10_000);
  await waitFor(() => sleeps.length === 2, 'the second request waits for the cooldown');

  assert.ok(
    !calls.some((url) => url.includes('/other')),
    'no request may be dispatched while the host is cooling down'
  );
  assert.equal(sleeps[1].ms, 2_000, 'the cooldown wait matches the Retry-After window');

  for (const sleep of sleeps) sleep.resolve();
  await Promise.all([limited, other]);

  const metrics = manager.getMetrics();
  assert.ok(metrics.cooldownWaits >= 1);
  assert.ok(metrics.cooldownMs >= 2_000);
  assert.ok(metrics.rateLimited429 >= 1);
});

test('rate limit: a Retry-After beyond the ceiling fails fast and bounds the cooldown', async () => {
  const clock: Clock = { t: 0 };
  const manager = new DestineRequestManager(
    { maxRetries: 2, maxRetryAfterMs: 1_000 },
    fakeDeps(clock)
  );
  const impl: typeof fetch = async () => jsonResponse('slow down', 429, { 'retry-after': '600' });

  const response = await manager.request('https://host.test/long', {}, impl, 10_000);

  assert.equal(response.status, 429, 'the caller receives the 429 rather than a long wait');
  assert.equal(manager.getMetrics().totalAttempts, 1, 'a long Retry-After must not be retried');
  assert.equal(manager.hostCooldownRemainingMs('host.test'), 1_000, 'cooldown is capped');
});

test('rate limit: an upstream 429 surfaces as a typed error with Retry-After', async () => {
  resetDestineRequestManager({ maxRetries: 0 });
  const impl: typeof fetch = async () => jsonResponse('slow down', 429, { 'retry-after': '7' });

  await assert.rejects(
    () => fetchWithTimeout('https://api.earthdatahub.test/chunk', {}, impl, 1_000),
    (error: unknown) => {
      assert.ok(error instanceof DestineRequestError);
      assert.equal(error.kind, 'rate-limit');
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterSec, 7);
      return true;
    }
  );
  resetDestineRequestManager();
});

test('rate limit: coalesced callers share one upstream call during the cooldown', async () => {
  const clock: Clock = { t: 0 };
  const manager = new DestineRequestManager({ maxRetries: 0 }, fakeDeps(clock));
  let dispatches = 0;
  const impl: typeof fetch = async () => {
    dispatches += 1;
    return jsonResponse();
  };

  await Promise.all([
    manager.request('https://host.test/shared', {}, impl, 5_000),
    manager.request('https://host.test/shared', {}, impl, 5_000),
  ]);

  assert.equal(dispatches, 1, 'identical concurrent GETs coalesce into one upstream call');
  assert.equal(manager.getMetrics().dedupedRequests, 1);
});

test('rate limit: a waiter aborted during the cooldown never reaches the upstream', async () => {
  const clock: Clock = { t: 0 };
  const sleeps: Array<{ ms: number; resolve: () => void }> = [];
  const manager = new DestineRequestManager(
    { maxRetries: 1, initialRetryDelayMs: 0 },
    {
      now: () => clock.t,
      sleep: (ms: number) =>
        new Promise<void>((resolve) => {
          sleeps.push({ ms, resolve });
        }),
      random: () => 0,
    }
  );
  const calls: string[] = [];
  const impl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    return url.includes('/limited') ? jsonResponse('slow down', 429, { 'retry-after': '2' }) : jsonResponse();
  };

  const limited = manager.request('https://host.test/limited', {}, impl, 10_000);
  await waitFor(() => sleeps.length === 1, 'the rate-limited request backs off');

  const controller = new AbortController();
  const cancelled = manager.request(
    'https://host.test/cancelled',
    { signal: controller.signal },
    impl,
    10_000
  );
  await waitFor(() => sleeps.length === 2, 'the cancelled request waits for the cooldown');

  controller.abort();
  await assert.rejects(cancelled, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });

  for (const sleep of sleeps) sleep.resolve();
  await limited;
  clock.t += 2_000;

  assert.ok(
    !calls.some((url) => url.includes('/cancelled')),
    'a cancelled waiter must never be dispatched'
  );
  const metrics = manager.getMetrics();
  assert.equal(metrics.active, 0);
  assert.equal(metrics.queued, 0);
  assert.equal(manager.hostCooldownRemainingMs('host.test'), 0, 'the cooldown still expired normally');
});

test('rate limit: maxRetries 0 still establishes the host cooldown', async () => {
  const clock: Clock = { t: 0 };
  const manager = new DestineRequestManager({ maxRetries: 0 }, fakeDeps(clock));
  const impl: typeof fetch = async () => jsonResponse('slow down', 429, { 'retry-after': '3' });

  const response = await manager.request('https://host.test/no-retries', {}, impl, 10_000);

  assert.equal(response.status, 429);
  assert.equal(manager.getMetrics().totalAttempts, 1, 'no retry may be attempted');
  assert.equal(
    manager.hostCooldownRemainingMs('host.test'),
    3_000,
    'a rate limit without retry budget must still pause the host'
  );
});

test('rate limit: the last 429 of an exhausted retry budget extends the cooldown', async () => {
  const clock: Clock = { t: 0 };
  const manager = new DestineRequestManager({ maxRetries: 2, initialRetryDelayMs: 0 }, fakeDeps(clock));
  const impl: typeof fetch = async () => jsonResponse('slow down', 429, { 'retry-after': '2' });

  const response = await manager.request('https://host.test/exhausted', {}, impl, 20_000);

  assert.equal(response.status, 429);
  assert.equal(manager.getMetrics().totalAttempts, 3, 'the retry budget is spent');
  assert.equal(
    manager.hostCooldownRemainingMs('host.test'),
    2_000,
    'the final 429 still holds the host off'
  );
});

test('rate limit: Retry-After delta-seconds reach the typed error unchanged', async () => {
  resetDestineRequestManager({ maxRetries: 0 });
  const impl: typeof fetch = async () => jsonResponse('slow down', 429, { 'retry-after': '42' });

  await assert.rejects(
    () => fetchWithTimeout('https://api.earthdatahub.test/delta', {}, impl, 1_000),
    (error: unknown) => {
      assert.ok(error instanceof DestineRequestError);
      assert.equal(error.kind, 'rate-limit');
      assert.equal(error.retryAfterSec, 42);
      return true;
    }
  );
  resetDestineRequestManager();
});

test('rate limit: Retry-After HTTP-date reaches the typed error as a duration', async () => {
  resetDestineRequestManager({ maxRetries: 0 });
  const retryAt = new Date(Date.now() + 30_000);
  const impl: typeof fetch = async () =>
    jsonResponse('slow down', 429, { 'retry-after': retryAt.toUTCString() });

  await assert.rejects(
    () => fetchWithTimeout('https://api.earthdatahub.test/date', {}, impl, 1_000),
    (error: unknown) => {
      assert.ok(error instanceof DestineRequestError);
      assert.equal(error.kind, 'rate-limit');
      assert.ok(error.retryAfterSec !== null, 'an HTTP-date must yield a retry delay');
      assert.ok(
        error.retryAfterSec! >= 28 && error.retryAfterSec! <= 31,
        `expected ~30s, got ${error.retryAfterSec}`
      );
      return true;
    }
  );
  resetDestineRequestManager();
});

test('metrics: a failed upstream request is counted exactly once', async () => {
  resetDestineRequestManager({ maxRetries: 0 });
  const before = getDestineRequestMetrics();

  // A 5xx is returned to the caller, which decides how to fail; it is still counted once.
  const serverError = await fetchWithTimeout(
    'https://api.earthdatahub.test/boom',
    {},
    async () => jsonResponse('boom', 500),
    1_000
  );
  assert.equal(serverError.status, 500);
  const afterServerError = getDestineRequestMetrics();
  assert.equal(afterServerError.failedRequests - before.failedRequests, 1);
  assert.equal(afterServerError.totalRequests - before.totalRequests, 1);

  const beforeLimits = getDestineRequestMetrics();
  await assert.rejects(
    () =>
      fetchWithTimeout(
        'https://api.earthdatahub.test/limit',
        {},
        async () => jsonResponse('slow down', 429, { 'retry-after': '5' }),
        1_000
      ),
    () => true
  );
  const afterRateLimit = getDestineRequestMetrics();
  assert.equal(afterRateLimit.failedRequests - beforeLimits.failedRequests, 1);
  assert.equal(afterRateLimit.totalRequests - beforeLimits.totalRequests, 1);
  assert.ok(
    afterRateLimit.rateLimited429 - beforeLimits.rateLimited429 >= 1,
    '429 attempts stay visible in the rate-limit counter'
  );
  resetDestineRequestManager();
});
