import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DestineRequestError,
  DestineRequestManager,
  getDestineManagerMetrics,
  parseRetryAfterHeader,
  readDestineRequestManagerConfig,
  destineRequestManager,
  reloadDestineRequestManagerConfig,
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

// The manager unrefs its own deadline, retry and abort timers, which is right for a server
// but lets Node 22 end this file while a test still awaits one of those timers, and the
// runner then reports every remaining test as cancelledByParent. One referenced handle for
// the file's lifetime is enough; it is cleared as soon as the file finishes.
const keepAlive = setInterval(() => undefined, 60_000);
test.after(() => clearInterval(keepAlive));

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

function createGate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function inflightKeys(manager: DestineRequestManager): string[] {
  const map = (manager as unknown as { inflight: Map<string, unknown> }).inflight;
  return [...map.keys()];
}

test('single-flight: equivalent concurrent GETs share one upstream call', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await gate.promise;
    return jsonResponse('shared-body');
  };

  const init = { headers: { Authorization: 'Bearer same-token', Accept: 'application/json' } };
  const first = manager.request('https://api.example.test/sf/equivalent', init, impl, 5_000);
  const second = manager.request('https://api.example.test/sf/equivalent', init, impl, 5_000);

  await waitFor(() => calls === 1, 'single upstream call');
  assert.equal(inflightKeys(manager).length, 1, 'one in-flight entry for an equivalent request');

  gate.open();
  const [a, b] = await Promise.all([first, second]);

  assert.equal(calls, 1, 'equivalent GETs must share one upstream call');
  assert.equal(await a.text(), 'shared-body');
  assert.equal(await b.text(), 'shared-body');
  assert.equal(manager.getMetrics().dedupedRequests, 1);
  assert.deepEqual(inflightKeys(manager), []);
});

test('single-flight: different Authorization values never share a response', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await gate.promise;
    return jsonResponse('body');
  };

  const url = 'https://api.example.test/sf/auth';
  const first = manager.request(url, { headers: { Authorization: 'Bearer alpha' } }, impl, 5_000);
  const second = manager.request(url, { headers: { Authorization: 'Bearer beta' } }, impl, 5_000);

  await waitFor(() => calls === 2, 'two upstream calls');
  assert.equal(inflightKeys(manager).length, 2, 'credentials must produce distinct in-flight keys');

  gate.open();
  await Promise.all([first, second]);

  assert.equal(calls, 2, 'requests with different credentials must not deduplicate');
  assert.equal(manager.getMetrics().dedupedRequests, 0);
});

test('single-flight: different Accept headers never share a response', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await gate.promise;
    return jsonResponse('body');
  };

  const url = 'https://api.example.test/sf/accept';
  const first = manager.request(url, { headers: { Accept: 'application/json' } }, impl, 5_000);
  const second = manager.request(url, { headers: { Accept: 'application/xml' } }, impl, 5_000);

  await waitFor(() => calls === 2, 'two upstream calls');
  gate.open();
  await Promise.all([first, second]);

  assert.equal(calls, 2, 'requests with different Accept headers must not deduplicate');
  assert.equal(manager.getMetrics().dedupedRequests, 0);
});

test('single-flight: response-affecting request options prevent deduplication', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await gate.promise;
    return jsonResponse('body');
  };

  const url = 'https://api.example.test/sf/options';
  const first = manager.request(url, { redirect: 'follow' }, impl, 5_000);
  const second = manager.request(url, { redirect: 'manual' }, impl, 5_000);

  await waitFor(() => calls === 2, 'two upstream calls');
  gate.open();
  await Promise.all([first, second]);

  assert.equal(calls, 2, 'different redirect modes must not deduplicate');

  // Equivalent options still deduplicate.
  const gate2 = createGate();
  let equivalentCalls = 0;
  const equivalentImpl: typeof fetch = async () => {
    equivalentCalls += 1;
    await gate2.promise;
    return jsonResponse('body');
  };
  const third = manager.request('https://api.example.test/sf/options-2', { redirect: 'follow' }, equivalentImpl, 5_000);
  const fourth = manager.request('https://api.example.test/sf/options-2', { redirect: 'follow' }, equivalentImpl, 5_000);
  await waitFor(() => equivalentCalls === 1, 'equivalent options share one call');
  gate2.open();
  await Promise.all([third, fourth]);
  assert.equal(equivalentCalls, 1);
});

test('single-flight: different fetch implementations never share a response', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let callsA = 0;
  let callsB = 0;

  const implA: typeof fetch = async () => {
    callsA += 1;
    await gate.promise;
    return jsonResponse('from-a');
  };
  const implB: typeof fetch = async () => {
    callsB += 1;
    await gate.promise;
    return jsonResponse('from-b');
  };

  const url = 'https://api.example.test/sf/impl';
  const first = manager.request(url, {}, implA, 5_000);
  const second = manager.request(url, {}, implB, 5_000);

  await waitFor(() => callsA === 1 && callsB === 1, 'both implementations invoked');
  gate.open();
  const [a, b] = await Promise.all([first, second]);

  assert.equal(callsA, 1);
  assert.equal(callsB, 1);
  assert.equal(await a.text(), 'from-a');
  assert.equal(await b.text(), 'from-b');
  assert.equal(manager.getMetrics().dedupedRequests, 0);
});

test('single-flight: header casing and representation do not defeat deduplication', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;

  const impl: typeof fetch = async () => {
    calls += 1;
    await gate.promise;
    return jsonResponse('body');
  };

  const asHeaders = new Headers();
  asHeaders.set('AUTHORIZATION', 'Bearer same');
  asHeaders.set('ACCEPT', 'application/json');

  const url = 'https://api.example.test/sf/casing';
  const first = manager.request(url, { headers: { Authorization: 'Bearer same', Accept: 'application/json' } }, impl, 5_000);
  const second = manager.request(url, { headers: { authorization: 'Bearer same', accept: 'application/json' } }, impl, 5_000);
  const third = manager.request(url, { headers: asHeaders }, impl, 5_000);

  await waitFor(() => calls === 1, 'single upstream call for equivalent headers');
  gate.open();
  await Promise.all([first, second, third]);

  assert.equal(calls, 1, 'equivalent headers must deduplicate regardless of casing or representation');
  assert.equal(manager.getMetrics().dedupedRequests, 2);
});

test('single-flight keys and diagnostics never contain raw credentials', async () => {
  const manager = new DestineRequestManager({ maxRetries: 0 });
  const headerSecret = 'edh_key_singleflight_header_secret_0123456789';
  const querySecret = 'singleflight_query_secret_9876543210';
  const gate = createGate();

  const impl: typeof fetch = async () => {
    await gate.promise;
    return jsonResponse('denied', 401);
  };

  const url = `https://api.example.test/sf/secrets?api_key=${querySecret}`;
  const pending = manager.request(url, { headers: { Authorization: `Bearer ${headerSecret}` } }, impl, 5_000);

  await waitFor(() => inflightKeys(manager).length === 1, 'in-flight registration');
  const [key] = inflightKeys(manager);

  assert.match(key, /^[a-f0-9]{64}$/, 'the key must be an opaque digest');
  for (const needle of [headerSecret, querySecret, 'Bearer', 'example.test', 'api_key']) {
    assert.equal(key.includes(needle), false, `in-flight key must not contain "${needle}"`);
  }

  gate.open();
  const response = await pending;
  assert.equal(response.status, 401);

  const metrics = manager.getMetrics();
  const serializedMetrics = JSON.stringify(metrics);
  for (const needle of [headerSecret, querySecret, 'Bearer']) {
    assert.equal(serializedMetrics.includes(needle), false, `metrics must not contain "${needle}"`);
  }
  assert.equal(metrics.authFailures, 1);

  // Error paths must stay clean too.
  const failing: typeof fetch = async () => {
    throw new TypeError('socket hang up');
  };
  await assert.rejects(
    manager.request(url, { headers: { Authorization: `Bearer ${headerSecret}` } }, failing, 5_000),
    (error: unknown) => {
      assert.ok(error instanceof DestineRequestError);
      for (const needle of [headerSecret, querySecret, 'Bearer']) {
        assert.equal(error.message.includes(needle), false, `error message must not contain "${needle}"`);
      }
      assert.equal(String(error).includes(headerSecret), false);
      return true;
    }
  );

  const afterError = JSON.stringify(manager.getMetrics());
  assert.equal(afterError.includes(headerSecret), false);
  assert.equal(afterError.includes(querySecret), false);
});

test('boot-time configuration reload applies environment overrides safely', async () => {
  const savedConcurrency = process.env.DESTINE_MAX_CONCURRENCY;
  const savedQueue = process.env.DESTINE_MAX_QUEUE_SIZE;

  try {
    process.env.DESTINE_MAX_CONCURRENCY = '2';
    process.env.DESTINE_MAX_QUEUE_SIZE = '7';
    reloadDestineRequestManagerConfig();

    const config = destineRequestManager.getConfig();
    assert.equal(config.globalConcurrency, 2, 'reload must apply the environment override');
    assert.equal(config.maxQueueSize, 7);
    assert.equal(config.maxRetries, 2, 'reload must not change the retry policy');
    assert.equal(config.initialRetryDelayMs, 500);

    const gate = createGate();
    let active = 0;
    let peak = 0;
    const impl: typeof fetch = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate.promise;
      active -= 1;
      return jsonResponse('ok');
    };

    const pending = Array.from({ length: 6 }, (_, index) =>
      destineRequestManager.request(`https://api.example.test/reload/${index}`, {}, impl, 5_000)
    );

    await waitFor(() => destineRequestManager.getMetrics().active === 2, 'reloaded limit reached');
    assert.equal(destineRequestManager.getMetrics().queued, 4);

    gate.open();
    await Promise.all(pending);

    assert.equal(peak, 2, 'the reloaded concurrency limit must be enforced');
    assert.equal(destineRequestManager.getMetrics().active, 0);
    assert.equal(destineRequestManager.getMetrics().queued, 0);
  } finally {
    if (savedConcurrency === undefined) delete process.env.DESTINE_MAX_CONCURRENCY;
    else process.env.DESTINE_MAX_CONCURRENCY = savedConcurrency;
    if (savedQueue === undefined) delete process.env.DESTINE_MAX_QUEUE_SIZE;
    else process.env.DESTINE_MAX_QUEUE_SIZE = savedQueue;
    resetDestineRequestManager();
  }
});

// Models a real fetch: the promise settles only when the gate opens, and rejects as soon
// as the signal handed to the transport is aborted.
function gatedFetch(
  gate: Promise<void>,
  body: string,
  onCall?: (signal: AbortSignal | undefined) => void
): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? undefined;
      onCall?.(signal);
      if (signal) {
        const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
        if (signal.aborted) {
          reject(abortError());
          return;
        }
        signal.addEventListener('abort', () => reject(abortError()), { once: true });
      }
      gate.then(() => resolve(jsonResponse(body)));
    });
}

test('single-flight: different caller timeouts are never shared', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  const impl = gatedFetch(gate.promise, 'body', () => {
    calls += 1;
  });

  const url = 'https://api.example.test/sf/timeout';
  const short = manager.request(url, {}, impl, 5_000);
  const long = manager.request(url, {}, impl, 9_000);

  await waitFor(() => calls === 2, 'both timeouts dispatched');
  assert.equal(inflightKeys(manager).length, 2, 'different budgets must not share an entry');

  gate.open();
  await Promise.all([short, long]);
  assert.equal(calls, 2);
  assert.equal(manager.getMetrics().dedupedRequests, 0);
});

test('single-flight: different operation deadlines share work and each caller stops at its own deadline', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  let upstreamSignal: AbortSignal | undefined;
  const impl = gatedFetch(gate.promise, 'shared-body', (signal) => {
    calls += 1;
    upstreamSignal = signal;
  });

  const url = 'https://api.example.test/sf/deadline-shared';
  const near = runWithDestineDeadline(60, () => manager.request(url, {}, impl, 5_000));
  const far = runWithDestineDeadline(30_000, () => manager.request(url, {}, impl, 5_000));

  await waitFor(() => calls === 1, 'shared upstream call');
  assert.equal(manager.getMetrics().dedupedRequests, 1, 'different deadlines must still share one request');

  await assert.rejects(near, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'deadline');
    return true;
  });
  assert.equal(upstreamSignal?.aborted, false, 'one deadline expiring must not cancel the other caller');

  gate.open();
  const response = await far;
  assert.equal(await response.text(), 'shared-body');
  assert.equal(calls, 1);
  assert.ok(manager.getMetrics().deadlineExceeded >= 1);
});

test('single-flight: the first caller aborting leaves shared work running for the second', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  let upstreamSignal: AbortSignal | undefined;
  const impl = gatedFetch(gate.promise, 'shared-body', (signal) => {
    calls += 1;
    upstreamSignal = signal;
  });

  const firstCaller = new AbortController();
  const secondCaller = new AbortController();
  const url = 'https://api.example.test/sf/abort-first';

  const first = manager.request(url, { signal: firstCaller.signal }, impl, 5_000);
  const second = manager.request(url, { signal: secondCaller.signal }, impl, 5_000);

  await waitFor(() => calls === 1, 'shared upstream call');
  assert.equal(manager.getMetrics().dedupedRequests, 1, 'signals must not prevent deduplication');

  firstCaller.abort();
  await assert.rejects(first, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });

  assert.equal(upstreamSignal?.aborted, false, 'one caller aborting must not abort shared work');

  gate.open();
  const secondResponse = await second;
  assert.equal(secondResponse.status, 200);
  assert.equal(await secondResponse.text(), 'shared-body');
  assert.equal(calls, 1);
});

test('single-flight: the second caller aborting does not cancel the first', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  let upstreamSignal: AbortSignal | undefined;
  const impl = gatedFetch(gate.promise, 'shared-body', (signal) => {
    calls += 1;
    upstreamSignal = signal;
  });

  const firstCaller = new AbortController();
  const secondCaller = new AbortController();
  const url = 'https://api.example.test/sf/abort-second';

  const first = manager.request(url, { signal: firstCaller.signal }, impl, 5_000);
  const second = manager.request(url, { signal: secondCaller.signal }, impl, 5_000);

  await waitFor(() => calls === 1, 'shared upstream call');
  secondCaller.abort();

  await assert.rejects(second, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });
  assert.equal(upstreamSignal?.aborted, false, 'the surviving caller must keep its work');

  gate.open();
  const firstResponse = await first;
  assert.equal(await firstResponse.text(), 'shared-body');
  assert.equal(calls, 1);
});

test('single-flight: the upstream request is aborted once the last waiter leaves', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  let upstreamSignal: AbortSignal | undefined;
  const impl = gatedFetch(gate.promise, 'body', (signal) => {
    calls += 1;
    upstreamSignal = signal;
  });

  const caller = new AbortController();
  const pending = manager.request('https://api.example.test/sf/abort-last', { signal: caller.signal }, impl, 5_000);

  await waitFor(() => calls === 1, 'upstream dispatched');
  caller.abort();

  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });
  await waitFor(() => upstreamSignal?.aborted === true, 'upstream abort after last waiter left');
  assert.deepEqual(inflightKeys(manager), [], 'the abandoned entry must not be reused');
});

test('single-flight: different user-agent headers are never shared', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  const impl = gatedFetch(gate.promise, 'body', () => {
    calls += 1;
  });

  const url = 'https://api.example.test/sf/user-agent';
  const first = manager.request(url, { headers: { 'User-Agent': 'gcdtp-client/1.0' } }, impl, 5_000);
  const second = manager.request(url, { headers: { 'User-Agent': 'gcdtp-client/2.0' } }, impl, 5_000);

  await waitFor(() => calls === 2, 'both user agents dispatched');
  gate.open();
  await Promise.all([first, second]);
  assert.equal(calls, 2, 'user-agent can change the representation and must isolate callers');
});

test('single-flight: equivalent callers with distinct signals still deduplicate', async () => {
  const manager = new DestineRequestManager();
  const gate = createGate();
  let calls = 0;
  const impl = gatedFetch(gate.promise, 'shared-body', () => {
    calls += 1;
  });

  const firstCaller = new AbortController();
  const secondCaller = new AbortController();
  const url = 'https://api.example.test/sf/equivalent-signals';
  const init = { headers: { 'User-Agent': 'gcdtp-client/1.0', Accept: 'application/json' } };

  const first = manager.request(url, { ...init, signal: firstCaller.signal }, impl, 5_000);
  const second = manager.request(url, { ...init, signal: secondCaller.signal }, impl, 5_000);

  await waitFor(() => calls === 1, 'single shared upstream call');
  assert.equal(manager.getMetrics().dedupedRequests, 1);

  gate.open();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(await a.text(), 'shared-body');
  assert.equal(await b.text(), 'shared-body');
  assert.equal(calls, 1);
});

test('cancellation: last waiter aborts while queued on the global semaphore', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 1, perHostConcurrency: 4 });
  const blockerGate = createGate();
  let calls = 0;
  const impl: typeof fetch = (input) => {
    calls += 1;
    return String(input).includes('/blocker')
      ? blockerGate.promise.then(() => jsonResponse('blocker'))
      : Promise.resolve(jsonResponse('victim'));
  };

  const blocker = manager.request('https://api.example.test/q/blocker', {}, impl, 5_000);
  await waitFor(() => calls === 1, 'blocker dispatched');

  const caller = new AbortController();
  const victim = manager.request('https://api.example.test/q/victim', { signal: caller.signal }, impl, 5_000);
  await waitFor(() => manager.getMetrics().queued === 1, 'victim queued on the global semaphore');

  caller.abort();
  await assert.rejects(victim, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });
  assert.equal(manager.getMetrics().queued, 0, 'the aborted waiter must leave the queue immediately');

  blockerGate.open();
  await blocker;
  assert.equal(calls, 1, 'an abandoned queued request must never reach the network');
  assert.equal(manager.getMetrics().active, 0, 'slot accounting returns to idle');
});

test('cancellation: last waiter aborts while queued on the per-host semaphore without leaking a global slot', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 2, perHostConcurrency: 1 });
  const blockerGate = createGate();
  let calls = 0;
  const impl: typeof fetch = (input) => {
    calls += 1;
    return String(input).includes('/blocker')
      ? blockerGate.promise.then(() => jsonResponse('blocker'))
      : Promise.resolve(jsonResponse('other'));
  };

  const blocker = manager.request('https://api.example.test/h/blocker', {}, impl, 5_000);
  await waitFor(() => calls === 1, 'blocker dispatched');

  const caller = new AbortController();
  const victim = manager.request('https://api.example.test/h/victim', { signal: caller.signal }, impl, 5_000);
  await waitFor(
    () => manager.getMetrics().byHost['api.example.test']?.queued === 1,
    'victim queued on the per-host semaphore'
  );

  caller.abort();
  await assert.rejects(victim, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });
  assert.equal(manager.getMetrics().byHost['api.example.test']?.queued, 0, 'host queue drains on abort');
  assert.equal(manager.getMetrics().queued, 0, 'global queue drains on abort');

  // The global concurrency limit is 2 and the blocker still holds one slot. A request to a
  // different host can only dispatch if the victim's global slot was returned.
  const other = manager.request('https://api.other.test/h/other', {}, impl, 5_000);
  await waitFor(() => calls === 2, 'second request dispatched while the blocker still holds its slot');
  assert.equal(await (await other).text(), 'other');

  blockerGate.open();
  await blocker;
});

test('cancellation: last waiter aborts during retry backoff and never retries', async () => {
  const backoffGate = createGate();
  let sleeps = 0;
  const manager = new DestineRequestManager(
    { maxRetries: 2 },
    {
      sleep: async () => {
        sleeps += 1;
        await backoffGate.promise;
      },
    }
  );

  let calls = 0;
  const impl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse('unavailable', 503);
  };

  const caller = new AbortController();
  const pending = manager.request('https://api.example.test/r/backoff', { signal: caller.signal }, impl, 5_000);

  await waitFor(() => calls === 1 && sleeps === 1, 'first attempt and retry backoff');
  caller.abort();
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });

  backoffGate.open();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1, 'an aborted request must not start another attempt');
  assert.equal(sleeps, 1);
  assert.equal(manager.getMetrics().active, 0);
});

test('cancellation: one waiter aborting while queued leaves the shared request for the survivor', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 1, perHostConcurrency: 4 });
  const blockerGate = createGate();
  let calls = 0;
  const impl: typeof fetch = (input) => {
    calls += 1;
    return String(input).includes('/blocker')
      ? blockerGate.promise.then(() => jsonResponse('blocker'))
      : Promise.resolve(jsonResponse('shared'));
  };

  const blocker = manager.request('https://api.example.test/m/blocker', {}, impl, 5_000);
  await waitFor(() => calls === 1, 'blocker dispatched');

  const leaving = new AbortController();
  const staying = new AbortController();
  const url = 'https://api.example.test/m/shared';
  const first = manager.request(url, { signal: leaving.signal }, impl, 5_000);
  const second = manager.request(url, { signal: staying.signal }, impl, 5_000);

  await waitFor(() => manager.getMetrics().queued === 1, 'shared request queued on the global semaphore');
  assert.equal(manager.getMetrics().dedupedRequests, 1, 'both callers share one queued request');

  leaving.abort();
  await assert.rejects(first, (error: unknown) => {
    assert.ok(error instanceof DestineRequestError);
    assert.equal(error.kind, 'aborted');
    return true;
  });
  assert.equal(manager.getMetrics().queued, 1, 'the surviving waiter must stay queued');

  blockerGate.open();
  await blocker;
  const response = await second;
  assert.equal(await response.text(), 'shared');
  assert.equal(calls, 2, 'blocker plus exactly one shared dispatch');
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
