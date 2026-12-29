import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DestineRequestManager,
  runWithDestineDeadline,
} from '../server/destineRequestManager.ts';

interface Gate {
  promise: Promise<void>;
  open: () => void;
}

function createGate(): Gate {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 1000; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function jsonResponse(body = 'ok', status = 200): Response {
  return new Response(body, { status });
}

/** A fetch stub that blocks every call until the gate opens, recording dispatch order. */
function gatedFetch(gate: Gate, order: string[]) {
  return (async (input: RequestInfo | URL) => {
    order.push(String(input));
    await gate.promise;
    return jsonResponse();
  }) as typeof fetch;
}

test('scheduling: interactive waiters are dispatched before background waiters', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 1, perHostConcurrency: 1 });
  const gate = createGate();
  const order: string[] = [];
  const impl = gatedFetch(gate, order);

  const blocker = manager.request('https://api.example.test/blocker', {}, impl, 5_000);
  await waitFor(() => order.length === 1, 'blocker dispatch');

  const background = manager.request(
    'https://api.example.test/background',
    {},
    impl,
    5_000,
    { priority: 'background' }
  );
  const interactive = manager.request(
    'https://api.example.test/interactive',
    {},
    impl,
    5_000,
    { priority: 'interactive' }
  );

  await waitFor(() => manager.getMetrics().queuedBackground === 1, 'background queued');
  await waitFor(() => manager.getMetrics().queuedInteractive === 1, 'interactive queued');

  gate.open();
  await Promise.all([blocker, background, interactive]);

  assert.deepEqual(order, [
    'https://api.example.test/blocker',
    'https://api.example.test/interactive',
    'https://api.example.test/background',
  ]);
});

test('scheduling: a long-waiting background request is not starved forever', async () => {
  let nowMs = 1_000;
  const manager = new DestineRequestManager(
    { globalConcurrency: 1, perHostConcurrency: 1 },
    {
      now: () => nowMs,
      sleep: async () => undefined,
      random: () => 0,
    }
  );
  const gate = createGate();
  const order: string[] = [];
  const impl = gatedFetch(gate, order);

  const blocker = manager.request('https://api.example.test/blocker', {}, impl, 60_000);
  await waitFor(() => order.length === 1, 'blocker dispatch');

  const background = manager.request('https://api.example.test/background', {}, impl, 60_000, {
    priority: 'background',
  });
  await waitFor(() => manager.getMetrics().queuedBackground === 1, 'background queued');

  // The background waiter ages past the starvation window before an interactive one arrives.
  nowMs += 6_000;
  const interactive = manager.request('https://api.example.test/interactive', {}, impl, 60_000, {
    priority: 'interactive',
  });
  await waitFor(() => manager.getMetrics().queuedInteractive === 1, 'interactive queued');

  gate.open();
  await Promise.all([blocker, background, interactive]);

  assert.equal(order[1], 'https://api.example.test/background');
});

test('scheduling: the priority class comes from the operation context', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 1, perHostConcurrency: 1 });
  const gate = createGate();
  const order: string[] = [];
  const impl = gatedFetch(gate, order);

  const blocker = manager.request('https://api.example.test/blocker', {}, impl, 5_000);
  await waitFor(() => order.length === 1, 'blocker dispatch');

  const background = runWithDestineDeadline(
    5_000,
    () => manager.request('https://api.example.test/background', {}, impl, 5_000),
    undefined,
    'background'
  );

  await waitFor(() => manager.getMetrics().queuedBackground === 1, 'context priority applied');
  assert.equal(manager.getMetrics().queuedInteractive, 0);

  gate.open();
  await Promise.all([blocker, background]);
});

test('scheduling: queue accounting drains to zero after mixed workloads', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 2, perHostConcurrency: 2 });
  const impl: typeof fetch = async () =>
    new Promise((resolve) => setTimeout(() => resolve(jsonResponse()), 2)) as Promise<Response>;

  const requests = [
    ...Array.from({ length: 6 }, (_, index) =>
      manager.request(`https://api.example.test/a/${index}`, {}, impl, 5_000)
    ),
    ...Array.from({ length: 6 }, (_, index) =>
      manager.request(`https://api.example.test/b/${index}`, {}, impl, 5_000, {
        priority: 'background',
      })
    ),
  ];
  await Promise.all(requests);

  const metrics = manager.getMetrics();
  assert.equal(metrics.active, 0, 'no active slot may leak');
  assert.equal(metrics.queued, 0, 'no waiter may leak');
  assert.equal(metrics.activeInteractive, 0);
  assert.equal(metrics.activeBackground, 0);
  assert.equal(metrics.totalAttempts, 12);
  const hosts = Object.values(metrics.byHost);
  assert.equal(
    hosts.reduce((sum, host) => sum + host.active, 0),
    0,
    'per-host slots must be released'
  );
});

test('scheduling: an aborted queued request releases its place and its slots', async () => {
  const manager = new DestineRequestManager({ globalConcurrency: 1, perHostConcurrency: 1 });
  const gate = createGate();
  const order: string[] = [];
  const impl = gatedFetch(gate, order);

  const blocker = manager.request('https://api.example.test/blocker', {}, impl, 5_000);
  await waitFor(() => order.length === 1, 'blocker dispatch');

  const controller = new AbortController();
  const aborted = manager.request(
    'https://api.example.test/aborted',
    { signal: controller.signal },
    impl,
    5_000,
    { priority: 'background' }
  );
  await waitFor(() => manager.getMetrics().queuedBackground === 1, 'aborted request queued');

  controller.abort();
  await assert.rejects(aborted, (error: unknown) => {
    assert.ok(error instanceof Error);
    return true;
  });
  await waitFor(() => manager.getMetrics().queuedBackground === 0, 'aborted waiter removed');

  const survivor = manager.request('https://api.example.test/survivor', {}, impl, 5_000);
  gate.open();
  await Promise.all([blocker, survivor]);

  const metrics = manager.getMetrics();
  assert.equal(metrics.active, 0);
  assert.equal(metrics.queued, 0);
  assert.deepEqual(order, [
    'https://api.example.test/blocker',
    'https://api.example.test/survivor',
  ]);
});
