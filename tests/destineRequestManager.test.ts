import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DestineRequestError,
  DestineRequestManager,
  getDestineManagerMetrics,
  parseRetryAfterHeader,
  readDestineRequestManagerConfig,
  resetDestineRequestManager,
  runWithDestineDeadline,
} from '../server/destineRequestManager.ts';
import { fetchWithTimeout } from '../server/destineEdh.ts';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function jsonResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

test('default configuration matches the programme values', () => {
  const config = readDestineRequestManagerConfig({});
  assert.equal(config.globalConcurrency, 4);
  assert.equal(config.perHostConcurrency, 4);
  assert.equal(config.maxRetries, 2);
  assert.equal(config.initialRetryDelayMs, 500);
  assert.equal(config.maxBackoffMs, 10_000);
  assert.equal(config.maxQueueSize, 100);
});

test('global active concurrency never exceeds four', async () => {
  const manager = new DestineRequestManager();
  let active = 0;
  let peak = 0;

  const impl: typeof fetch = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await delay(5);
    active -= 1;
    return jsonResponse('ok');
  };

  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      manager.request(`https://api.example.test/chunk/${index}`, {}, impl, 2_000)
    )
  );

  assert.equal(responses.length, 20);
  assert.equal(peak, 4, 'exactly four slots should be used');
  assert.ok(peak <= 4, `peak concurrency ${peak} must not exceed 4`);
  assert.equal(manager.getMetrics().peakActive, 4);
});

test('slots are fully recovered after queued handoffs', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 4, perHostConcurrency: 4 });
  const impl: typeof fetch = async () => {
    await delay(2);
    return jsonResponse('ok');
  };

  // Two waves with more requests than slots, so queued handoffs occur in both.
  for (let wave = 0; wave < 2; wave += 1) {
    const responses = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        manager.request(`https://api.example.test/wave/${wave}/${index}`, {}, impl, 5_000)
      )
    );
    assert.equal(responses.length, 16, `wave ${wave} must drain completely`);
    const metrics = manager.getMetrics();
    assert.equal(metrics.active, 0, `wave ${wave} must release every slot`);
    assert.equal(metrics.queued, 0, `wave ${wave} must leave no queued work`);
  }
});

test('per-host concurrency is enforced independently of the global limit', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 4, perHostConcurrency: 2 });
  const activeByHost = new Map<string, number>();
  const peakByHost = new Map<string, number>();
  let globalActive = 0;
  let globalPeak = 0;

  const impl: typeof fetch = async (input) => {
    const host = new URL(String(input)).host;
    const hostActive = (activeByHost.get(host) ?? 0) + 1;
    activeByHost.set(host, hostActive);
    peakByHost.set(host, Math.max(peakByHost.get(host) ?? 0, hostActive));
    globalActive += 1;
    globalPeak = Math.max(globalPeak, globalActive);

    await delay(5);

    activeByHost.set(host, (activeByHost.get(host) ?? 1) - 1);
    globalActive -= 1;
    return jsonResponse('ok');
  };

  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      manager.request(`https://${index % 2 === 0 ? 'alpha' : 'beta'}.test/z/${index}`, {}, impl, 2_000)
    )
  );

  assert.equal(peakByHost.get('alpha.test'), 2);
  assert.equal(peakByHost.get('beta.test'), 2);
  assert.ok(globalPeak <= 4, `global peak ${globalPeak} must not exceed 4`);
});

test('concurrent identical requests execute only once', async () => {
  const manager = new DestineRequestManager();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await delay(5);
    return jsonResponse('payload');
  };

  const [first, second] = await Promise.all([
    manager.request('https://api.example.test/same', {}, impl, 2_000),
    manager.request('https://api.example.test/same', {}, impl, 2_000),
  ]);

  assert.equal(calls, 1, 'identical in-flight requests must be deduplicated');
  assert.equal(await first.text(), 'payload');
  assert.equal(await second.text(), 'payload', 'each caller receives an independent body');
  assert.equal(manager.getMetrics().dedupedRequests, 1);
});

test('requests with different parameters are not deduplicated', async () => {
  const manager = new DestineRequestManager();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await delay(5);
    return jsonResponse('payload');
  };

  await Promise.all([
    manager.request('https://api.example.test/chunk?var=tas', {}, impl, 2_000),
    manager.request('https://api.example.test/chunk?var=pr', {}, impl, 2_000),
  ]);

  assert.equal(calls, 2);
  assert.equal(manager.getMetrics().dedupedRequests, 0);
});

test('failed promises are removed from single-flight storage', async () => {
  const manager = new DestineRequestManager({ maxRetries: 0 });
  const url = 'https://api.example.test/flaky';
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('socket hang up');
    return jsonResponse('recovered');
  };

  await assert.rejects(manager.request(url, {}, impl, 2_000), (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'network');
    return true;
  });

  const recovered = await manager.request(url, {}, impl, 2_000);
  assert.equal(recovered.status, 200);
  assert.equal(calls, 2, 'a later request must not reuse the failed promise');

  // Concurrent failures are also evicted, so a following request refetches.
  let concurrentCalls = 0;
  const failing: typeof fetch = async () => {
    concurrentCalls += 1;
    throw new TypeError('connection reset');
  };
  const [a, b] = await Promise.allSettled([
    manager.request('https://api.example.test/dual', {}, failing, 2_000),
    manager.request('https://api.example.test/dual', {}, failing, 2_000),
  ]);
  assert.equal(a.status, 'rejected');
  assert.equal(b.status, 'rejected');
  assert.equal(concurrentCalls, 1, 'the two concurrent callers shared one attempt');

  const afterFailure: typeof fetch = async () => jsonResponse('ok');
  const recoveredAgain = await manager.request('https://api.example.test/dual', {}, afterFailure, 2_000);
  assert.equal(recoveredAgain.status, 200);
});

test('HTTP 429 honours Retry-After expressed in seconds', async () => {
  const sleeps: number[] = [];
  const manager = new DestineRequestManager(
    {},
    {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    }
  );

  let calls = 0;
  const impl: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) return jsonResponse('slow down', 429, { 'retry-after': '2' });
    return jsonResponse('ok');
  };

  const response = await manager.request('https://api.example.test/throttled', {}, impl, 2_000);

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [2_000]);
  assert.equal(manager.getMetrics().retryAfterHonored, 1);
  assert.equal(manager.getMetrics().rateLimited429, 1);
});

test('HTTP 429 honours Retry-After expressed as an HTTP-date', async () => {
  const nowMs = 1_700_000_000_000;
  const sleeps: number[] = [];
  const manager = new DestineRequestManager(
    {},
    {
      now: () => nowMs,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    }
  );

  let calls = 0;
  const impl: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse('slow down', 429, {
        'retry-after': new Date(nowMs + 3_000).toUTCString(),
      });
    }
    return jsonResponse('ok');
  };

  const response = await manager.request('https://api.example.test/dated', {}, impl, 2_000);

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [3_000]);
});

test('Retry-After beyond the configured ceiling fails fast instead of waiting', async () => {
  const sleeps: number[] = [];
  const manager = new DestineRequestManager(
    { maxRetryAfterMs: 10_000 },
    {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    }
  );

  let calls = 0;
  const impl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse('slow down', 429, { 'retry-after': '3600' });
  };

  const response = await manager.request('https://api.example.test/long-wait', {}, impl, 2_000);

  assert.equal(response.status, 429);
  assert.equal(calls, 1, 'an unserviceable Retry-After must not be retried');
  assert.deepEqual(sleeps, []);
});

test('transient 5xx failures retry within the configured limit', async () => {
  const sleeps: number[] = [];
  const manager = new DestineRequestManager(
    { maxRetries: 2 },
    {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    }
  );

  let calls = 0;
  const flaky: typeof fetch = async () => {
    calls += 1;
    if (calls < 3) return jsonResponse('boom', 503);
    return jsonResponse('ok');
  };

  const recovered = await manager.request('https://api.example.test/retry', {}, flaky, 2_000);
  assert.equal(recovered.status, 200);
  assert.equal(calls, 3, 'two retries after the initial attempt');
  assert.equal(sleeps.length, 2);
  assert.deepEqual(sleeps, [500, 1_000], 'exponential backoff with deterministic jitter');

  let exhaustedCalls = 0;
  const alwaysDown: typeof fetch = async () => {
    exhaustedCalls += 1;
    return jsonResponse('down', 500);
  };
  const exhausted = await manager.request('https://api.example.test/down', {}, alwaysDown, 2_000);
  assert.equal(exhausted.status, 500);
  assert.equal(exhaustedCalls, 3, 'retries are bounded by maxRetries');
});

test('authentication, authorisation, bad request and 404 responses are not retried', async () => {
  for (const status of [400, 401, 403, 404, 426]) {
    const manager = new DestineRequestManager({}, { sleep: async () => undefined });
    let calls = 0;
    const impl: typeof fetch = async () => {
      calls += 1;
      return jsonResponse('nope', status);
    };

    const response = await manager.request(`https://api.example.test/status/${status}`, {}, impl, 2_000);
    assert.equal(response.status, status);
    assert.equal(calls, 1, `HTTP ${status} must not be retried`);
  }
});

test('queue overflow is rejected safely without dropping in-flight work', async () => {
  const manager = new DestineRequestManager({
    globalConcurrency: 1,
    perHostConcurrency: 1,
    maxQueueSize: 2,
    maxRetries: 0,
  });

  const gate: {
    released: boolean;
    waiters: Array<() => void>;
    wait: () => Promise<void>;
    releaseAll: () => void;
  } = {
    released: false,
    waiters: [],
    wait: () => {
      if (gate.released) return Promise.resolve();
      return new Promise<void>((resolve) => {
        gate.waiters.push(resolve);
      });
    },
    releaseAll: () => {
      gate.released = true;
      const waiters = gate.waiters.splice(0, gate.waiters.length);
      for (const resolve of waiters) resolve();
    },
  };

  const impl: typeof fetch = async () => {
    await gate.wait();
    return jsonResponse('ok');
  };

  const pending = Array.from({ length: 5 }, (_, index) =>
    manager.request(`https://api.example.test/queued/${index}`, {}, impl, 5_000)
  );

  const settled = await Promise.allSettled(pending.slice(3));
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  for (const outcome of settled) {
    assert.ok(outcome.status === 'rejected');
    assert.ok(outcome.reason instanceof DestineRequestError);
    assert.equal(outcome.reason.kind, 'queue-full');
  }
  assert.equal(manager.getMetrics().queueOverflow, 2);

  gate.releaseAll();
  const completed = await Promise.allSettled(pending.slice(0, 3));
  assert.equal(completed.filter((outcome) => outcome.status === 'fulfilled').length, 3);
});

test('operation deadlines cancel both queued and active requests', async () => {
  const manager = new DestineRequestManager({
    globalConcurrency: 1,
    perHostConcurrency: 1,
    maxRetries: 0,
  });

  const neverResolves: typeof fetch = () => new Promise<Response>(() => undefined);

  const activeRequest = runWithDestineDeadline(40, () =>
    manager.request('https://api.example.test/slow/1', {}, neverResolves, 30_000)
  );
  const queuedRequest = runWithDestineDeadline(40, () =>
    manager.request('https://api.example.test/slow/2', {}, neverResolves, 30_000)
  );

  const [activeOutcome, queuedOutcome] = await Promise.allSettled([activeRequest, queuedRequest]);

  assert.equal(activeOutcome.status, 'rejected');
  assert.equal(queuedOutcome.status, 'rejected');
  assert.ok(activeOutcome.status === 'rejected' && activeOutcome.reason instanceof DestineRequestError);
  assert.equal((activeOutcome as PromiseRejectedResult).reason.kind, 'deadline');
  assert.equal((queuedOutcome as PromiseRejectedResult).reason.kind, 'deadline');
  assert.ok(manager.getMetrics().deadlineExceeded >= 1);
  assert.equal(manager.getMetrics().active, 0);
});

test('individual request timeouts are preserved when no operation deadline is set', async () => {
  const manager = new DestineRequestManager({ maxRetries: 0 });
  const neverResolves: typeof fetch = () => new Promise<Response>(() => undefined);

  const startedAt = Date.now();
  await assert.rejects(
    manager.request('https://api.example.test/timeout', {}, neverResolves, 30),
    (error: unknown) => {
      assert.ok(error instanceof DestineRequestError);
      assert.equal(error.kind, 'timeout');
      return true;
    }
  );
  assert.ok(Date.now() - startedAt < 2_000, 'the per-attempt timeout must fire promptly');
  assert.equal(manager.getMetrics().timeouts, 1);
});

test('retry delays release concurrency slots before sleeping', async () => {
  const sleepGate: { entered: number; waiters: Array<() => void>; wait: () => Promise<void> } = {
    entered: 0,
    waiters: [],
    wait: () =>
      new Promise<void>((resolve) => {
        sleepGate.entered += 1;
        sleepGate.waiters.push(resolve);
      }),
  };

  const manager = new DestineRequestManager(
    {
      globalConcurrency: 1,
      perHostConcurrency: 1,
      maxRetries: 2,
      initialRetryDelayMs: 1_000,
      maxBackoffMs: 1_000,
    },
    { sleep: () => sleepGate.wait() }
  );

  const order: string[] = [];
  let slowCalls = 0;

  const impl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/slow')) {
      slowCalls += 1;
      if (slowCalls === 1) return jsonResponse('retry me', 500);
      return jsonResponse('slow-ok');
    }
    return jsonResponse('fast-ok');
  };

  const slow = manager.request('https://api.example.test/slow', {}, impl, 5_000);
  await waitFor(() => sleepGate.entered === 1, 'backoff sleep');

  // The retrying request is sleeping; its slot must already be available.
  assert.equal(manager.getMetrics().active, 0, 'a sleeping retry must not hold a slot');
  assert.equal(manager.getMetrics().queued, 0);

  const fastResponse = await manager.request('https://api.example.test/fast', {}, impl, 5_000);
  order.push(`fast:${fastResponse.status}`);

  for (const resolve of sleepGate.waiters.splice(0, sleepGate.waiters.length)) resolve();
  const slowResponse = await slow;
  order.push(`slow:${slowResponse.status}`);

  assert.deepEqual(order, ['fast:200', 'slow:200']);
  assert.equal(slowCalls, 2);
});

test('manager metrics never contain credentials', async () => {
  const manager = new DestineRequestManager({ maxRetries: 0 });
  const secret = 'edh_key_metrics_secret_987654321';
  const impl: typeof fetch = async () => jsonResponse('boom', 503);

  await manager.request(
    'https://api.earthdatahub.destine.eu/era5/chunk',
    { headers: { Authorization: `Bearer ${secret}` } },
    impl,
    2_000
  );

  const serialized = JSON.stringify(manager.getMetrics());
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes('Bearer'), false);
  assert.ok(manager.getMetrics().lastError);
});

test('Retry-After parsing supports seconds, HTTP-dates and garbage', () => {
  const nowMs = 1_700_000_000_000;
  assert.equal(parseRetryAfterHeader('5', nowMs), 5_000);
  assert.equal(parseRetryAfterHeader(' 0 ', nowMs), 0);
  assert.equal(parseRetryAfterHeader(new Date(nowMs + 2_000).toUTCString(), nowMs), 2_000);
  assert.equal(parseRetryAfterHeader('not-a-date', nowMs), null);
  assert.equal(parseRetryAfterHeader(null, nowMs), null);
  assert.equal(parseRetryAfterHeader('', nowMs), null);
});

test('fetchWithTimeout routes every upstream call through the shared manager', async () => {
  resetDestineRequestManager();
  let active = 0;
  let peak = 0;

  const impl: typeof fetch = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await delay(5);
    active -= 1;
    return jsonResponse('ok');
  };

  const responses = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      fetchWithTimeout(`https://api.earthdatahub.destine.eu/zarr/${index}`, {}, impl, 2_000)
    )
  );

  assert.equal(responses.length, 12);
  assert.ok(peak <= 4, `shared manager peak ${peak} must not exceed 4`);
  assert.equal(peak, 4);
  assert.ok(getDestineManagerMetrics().totalAttempts >= 12);
  resetDestineRequestManager();
});
