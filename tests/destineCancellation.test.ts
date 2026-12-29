import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { destineAccess, resetDestineAccessState } from '../server/destineAccess.ts';
import { DestineRequestError, resetDestineRequestManager } from '../server/destineRequestManager.ts';
import { fetchWithTimeout } from '../server/destineEdh.ts';

const UPSTREAM_URL = 'https://upstream.example.test/data';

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
  for (let i = 0; i < 800; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, { status });
}

interface ProbeState {
  calls: number;
  signals: Array<AbortSignal | undefined>;
  impl: typeof fetch;
}

function gatedProbe(gate: Gate): ProbeState {
  const state: ProbeState = {
    calls: 0,
    signals: [],
    impl: (_input, init) => {
      const signal = init?.signal ?? undefined;
      state.calls += 1;
      state.signals.push(signal);
      if (signal) {
        const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
        if (signal.aborted) return Promise.reject(abortError());
        signal.addEventListener('abort', () => undefined, { once: true });
      }
      return gate.promise.then(() => jsonResponse('payload'));
    },
  };
  return state;
}

function createProbeApp(state: ProbeState) {
  const app = express();
  app.get('/probe', ...destineAccess('climate'), async (_req, res) => {
    try {
      const response = await fetchWithTimeout(UPSTREAM_URL, {}, state.impl, 5_000);
      if (!res.writableEnded) res.json({ ok: true, status: response.status });
    } catch (error) {
      const kind = error instanceof DestineRequestError ? error.kind : 'unknown';
      if (!res.writableEnded && !res.destroyed) {
        res.status(kind === 'aborted' ? 499 : 502).json({ kind });
      }
    }
  });
  return app;
}

interface RunningApp {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startProbeApp(state: ProbeState): Promise<RunningApp> {
  const server = http.createServer(createProbeApp(state));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function collect(url: string): { request: http.ClientRequest; response: Promise<{ status: number; body: string }> } {
  let resolveResponse: (value: { status: number; body: string }) => void = () => undefined;
  const response = new Promise<{ status: number; body: string }>((resolve) => {
    resolveResponse = resolve;
  });
  const request = http.get(url, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      body += chunk;
    });
    res.on('end', () => resolveResponse({ status: res.statusCode ?? 0, body }));
  });
  request.on('error', () => undefined);
  return { request, response };
}

test('cancellation: a client disconnect aborts the abandoned upstream request', async () => {
  resetDestineRequestManager();
  resetDestineAccessState();
  const gate = createGate();
  const state = gatedProbe(gate);
  const app = await startProbeApp(state);

  try {
    const { request } = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.calls === 1, 'upstream dispatch');
    assert.equal(state.signals[0]?.aborted, false);

    request.destroy();
    await waitFor(() => state.signals[0]?.aborted === true, 'upstream abort after client disconnect');
  } finally {
    gate.open();
    await app.close();
  }
});

test('cancellation: a normally completed response never aborts upstream work', async () => {
  resetDestineRequestManager();
  resetDestineAccessState();
  const gate = createGate();
  const state = gatedProbe(gate);
  const app = await startProbeApp(state);

  try {
    const { response } = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.calls === 1, 'upstream dispatch');
    gate.open();

    const result = await response;
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true, status: 200 });
    assert.equal(state.signals[0]?.aborted, false, 'a finished response must not cancel upstream work');
  } finally {
    gate.open();
    await app.close();
  }
});

test('cancellation: one of two sharing clients disconnecting leaves the request for the other', async () => {
  resetDestineRequestManager();
  resetDestineAccessState();
  const gate = createGate();
  const state = gatedProbe(gate);
  const app = await startProbeApp(state);

  try {
    const first = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.calls === 1, 'first upstream dispatch');

    const second = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.calls === 1 && state.signals.length === 1, 'second client attached');
    // Give the second request time to join the in-flight entry.
    await new Promise((resolve) => setTimeout(resolve, 20));

    first.request.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(state.signals[0]?.aborted, false, 'the surviving client must keep the shared request');

    gate.open();
    const result = await second.response;
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true, status: 200 });
    assert.equal(state.calls, 1, 'both clients share a single upstream request');
  } finally {
    gate.open();
    await app.close();
  }
});

test('cancellation: the last disconnecting client aborts the abandoned upstream request', async () => {
  resetDestineRequestManager();
  resetDestineAccessState();
  const gate = createGate();
  const state = gatedProbe(gate);
  const app = await startProbeApp(state);

  try {
    const first = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.calls === 1, 'first upstream dispatch');

    const second = collect(`${app.baseUrl}/probe`);
    await waitFor(() => state.signals.length === 1, 'second client attached');
    await new Promise((resolve) => setTimeout(resolve, 20));

    first.request.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(state.signals[0]?.aborted, false, 'one disconnect must not cancel the shared request');

    second.request.destroy();
    await waitFor(() => state.signals[0]?.aborted === true, 'upstream abort after the last client left');
  } finally {
    gate.open();
    await app.close();
  }
});
