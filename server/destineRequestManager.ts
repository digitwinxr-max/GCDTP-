import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type {
  NextFunction,
  Request as ExpressRequest,
  RequestHandler,
  Response as ExpressResponse,
} from 'express';

/** Interactive work (map, dashboards) is scheduled ahead of background extractions. */
export type DestinePriority = 'interactive' | 'background';

export type DestineRequestErrorKind =
  | 'auth'
  | 'rate-limit'
  | 'timeout'
  | 'server'
  | 'network'
  | 'deadline'
  | 'queue-full'
  | 'aborted';

export class DestineRequestError extends Error {
  readonly kind: DestineRequestErrorKind;
  readonly status: number | null;
  readonly host: string | null;
  readonly retryAfterSec: number | null;

  constructor(
    kind: DestineRequestErrorKind,
    message: string,
    extra: { status?: number | null; host?: string | null; retryAfterSec?: number | null } = {}
  ) {
    super(message);
    this.name = 'DestineRequestError';
    this.kind = kind;
    this.status = extra.status ?? null;
    this.host = extra.host ?? null;
    this.retryAfterSec = extra.retryAfterSec ?? null;
  }
}

export interface DestineRequestManagerConfig {
  globalConcurrency: number;
  perHostConcurrency: number;
  maxRetries: number;
  initialRetryDelayMs: number;
  maxBackoffMs: number;
  maxQueueSize: number;
  maxRetryAfterMs: number;
  retryStatuses: number[];
}

export interface DestineManagerMetrics {
  active: number;
  queued: number;
  queuedInteractive: number;
  queuedBackground: number;
  activeInteractive: number;
  activeBackground: number;
  peakActive: number;
  peakQueued: number;
  totalAttempts: number;
  retriedAttempts: number;
  dedupedRequests: number;
  rateLimited429: number;
  retryAfterHonored: number;
  cooldownWaits: number;
  cooldownMs: number;
  authFailures: number;
  timeouts: number;
  deadlineExceeded: number;
  queueOverflow: number;
  networkErrors: number;
  serverErrors: number;
  byHost: Record<
    string,
    { active: number; queued: number; queuedInteractive: number; queuedBackground: number; total: number }
  >;
  lastError: string | null;
}

export interface DestineRequestManagerDeps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

export interface DestineAttemptInfo {
  attempt: number;
  status: number | null;
  error?: DestineRequestErrorKind;
}

export interface DestineRequestOptions {
  onAttempt?: (info: DestineAttemptInfo) => void;
  priority?: DestinePriority;
}

const DEFAULT_CONFIG: DestineRequestManagerConfig = {
  globalConcurrency: 4,
  perHostConcurrency: 4,
  maxRetries: 2,
  initialRetryDelayMs: 500,
  maxBackoffMs: 10_000,
  maxQueueSize: 100,
  maxRetryAfterMs: 10_000,
  retryStatuses: [408, 429, 500, 502, 503, 504],
};

const DEFAULT_DEPS: DestineRequestManagerDeps = {
  now: () => Date.now(),
  sleep: (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    }),
  random: () => Math.random(),
};

function positiveInt(raw: string | undefined, fallback: number, min: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.round(parsed));
}

export function readDestineRequestManagerConfig(
  env: NodeJS.ProcessEnv = process.env
): DestineRequestManagerConfig {
  return {
    globalConcurrency: positiveInt(env.DESTINE_MAX_CONCURRENCY, 4, 1),
    perHostConcurrency: positiveInt(env.DESTINE_MAX_PER_HOST, 4, 1),
    maxRetries: positiveInt(env.DESTINE_MAX_RETRIES, 2, 0),
    initialRetryDelayMs: positiveInt(env.DESTINE_RETRY_INITIAL_DELAY_MS, 500, 0),
    maxBackoffMs: positiveInt(env.DESTINE_RETRY_MAX_BACKOFF_MS, 10_000, 0),
    maxQueueSize: positiveInt(env.DESTINE_MAX_QUEUE_SIZE, 100, 0),
    maxRetryAfterMs: positiveInt(env.DESTINE_MAX_RETRY_AFTER_MS, 10_000, 0),
    retryStatuses: [...DEFAULT_CONFIG.retryStatuses],
  };
}

export function parseRetryAfterHeader(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return null;
  return Math.max(0, parsedMs - nowMs);
}

interface BufferedResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: Buffer;
}

interface Waiter {
  grant: () => void;
  fail: (error: Error) => void;
  timer?: NodeJS.Timeout;
  priority: DestinePriority;
  enqueuedAt: number;
}

const DEFAULT_BACKGROUND_STARVATION_MS = 5_000;

class Semaphore {
  private active = 0;
  private readonly waiters: Waiter[] = [];
  private readonly limit: number;
  private readonly now: () => number;
  private readonly starvationMs: number;

  constructor(limit: number, now: () => number, starvationMs: number = DEFAULT_BACKGROUND_STARVATION_MS) {
    this.limit = limit;
    this.now = now;
    this.starvationMs = starvationMs;
  }

  get activeCount(): number {
    return this.active;
  }

  get queueLength(): number {
    return this.waiters.length;
  }

  queueLengths(): { interactive: number; background: number } {
    let interactive = 0;
    let background = 0;
    for (const waiter of this.waiters) {
      if (waiter.priority === 'interactive') interactive += 1;
      else background += 1;
    }
    return { interactive, background };
  }

  acquire(
    deadlineAt?: number,
    signal?: AbortSignal,
    priority: DestinePriority = 'interactive'
  ): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));
    }
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let onAbort: () => void = () => undefined;

      const detach = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        if (waiter.timer) clearTimeout(waiter.timer);
      };

      const waiter: Waiter = {
        priority,
        enqueuedAt: this.now(),
        grant: () => {
          if (settled) return;
          settled = true;
          detach();
          this.active += 1;
          resolve();
        },
        fail: (error: Error) => {
          if (settled) return;
          settled = true;
          detach();
          reject(error);
        },
      };

      // An aborted waiter never held a slot, so removing it from the queue keeps the
      // active count intact and leaves the slot for the next waiter.
      onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        waiter.fail(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));
      };

      if (deadlineAt !== undefined) {
        const remaining = deadlineAt - this.now();
        waiter.timer = setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          waiter.fail(
            new DestineRequestError('deadline', 'DestinE operation deadline exceeded while queued.')
          );
        }, Math.max(0, remaining));
        waiter.timer.unref?.();
      }

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
          onAbort();
          return;
        }
      }

      this.waiters.push(waiter);
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.takeNext();
    // grant() re-increments, so the slot is handed over without inflating the count.
    if (next) next.grant();
  }

  /**
   * Interactive waiters are served first, but a background waiter that has waited longer
   * than the starvation window takes the slot, so bulk extraction cannot be locked out by
   * continuous interactive traffic.
   */
  private takeNext(): Waiter | undefined {
    if (this.waiters.length === 0) return undefined;
    const nowMs = this.now();
    const starved = this.waiters.findIndex(
      (waiter) => waiter.priority === 'background' && nowMs - waiter.enqueuedAt >= this.starvationMs
    );
    if (starved >= 0) return this.waiters.splice(starved, 1)[0];
    const interactive = this.waiters.findIndex((waiter) => waiter.priority === 'interactive');
    if (interactive >= 0) return this.waiters.splice(interactive, 1)[0];
    return this.waiters.shift();
  }
}

const HOP_BY_HOP_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
]);

function collectHeaders(headers: Headers): Record<string, string> {
  const collected: Record<string, string> = {};
  headers.forEach((value, name) => {
    const key = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(key)) return;
    collected[key] = value;
  });
  return collected;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'unknown-host';
  }
}

function safeTarget(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return 'unknown-target';
  }
}

// Headers that only affect transport framing or tracing. They never change the response
// body, so excluding them keeps equivalent requests deduplicable. user-agent is NOT in
// this set: upstreams may serve different representations per client.
const TRANSPORT_ONLY_HEADERS = new Set([
  'accept-encoding',
  'connection',
  'content-length',
  'date',
  'expect',
  'host',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'traceparent',
  'tracestate',
  'x-request-id',
  'x-correlation-id',
]);

// RequestInit fields that can change what the server returns for the same URL.
const RESPONSE_AFFECTING_OPTIONS = [
  'credentials',
  'mode',
  'redirect',
  'cache',
  'referrer',
  'referrerPolicy',
  'integrity',
] as const;

const fetchImplementationIds = new WeakMap<object, number>();
let nextFetchImplementationId = 1;

function fetchImplementationId(impl: typeof fetch): number {
  if (impl === globalThis.fetch) return 0;
  const known = fetchImplementationIds.get(impl);
  if (known !== undefined) return known;
  const id = nextFetchImplementationId;
  nextFetchImplementationId += 1;
  fetchImplementationIds.set(impl, id);
  return id;
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

// Every header value is digested, so credentials never reach a key, log or metric.
function headerFingerprint(init: RequestInit): string {
  const entries: string[] = [];
  new Headers(init.headers as HeadersInit | undefined).forEach((value, name) => {
    const lower = name.toLowerCase();
    if (TRANSPORT_ONLY_HEADERS.has(lower)) return;
    entries.push(`${lower}=${sha256Hex(value)}`);
  });
  entries.sort();
  return entries.join('&');
}

function bodyFingerprint(body: RequestInit['body']): string | null {
  if (body === null || body === undefined) return 'none';
  if (typeof body === 'string') return sha256Hex(body);
  if (body instanceof URLSearchParams) return sha256Hex(body.toString());
  if (body instanceof ArrayBuffer) return sha256Hex(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) {
    return sha256Hex(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  }
  // Streams, FormData and similar bodies cannot be fingerprinted safely, so never share them.
  return null;
}

/**
 * Identity of an in-flight request for single-flight purposes. Returns null when the
 * request must not be shared (non-GET, or a body that cannot be fingerprinted).
 *
 * The caller's per-request timeout is part of the identity, because it is a fixed property
 * of the call site: sharing work with a different transport budget would let one caller's
 * timeout expire for the other. The operation deadline and the AbortSignal are deliberately
 * absent - both are enforced per caller while waiting, so callers keep independent budgets
 * and cancellation without losing the ability to share work across concurrent requests.
 */
function buildSingleFlightKey(
  method: string,
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number
): string | null {
  if (method !== 'GET') return null;
  const body = bodyFingerprint(init.body);
  if (body === null) return null;

  let headers: string;
  try {
    headers = headerFingerprint(init);
  } catch {
    // Headers that cannot be normalised must not fail the request, so skip sharing it.
    return null;
  }

  const material = [
    method,
    url,
    headers,
    `body=${body}`,
    ...RESPONSE_AFFECTING_OPTIONS.map((name) => `${name}=${String(init[name] ?? '')}`),
    `timeout=${timeoutMs}`,
    `impl=${fetchImplementationId(fetchImpl)}`,
  ].join('\n');
  return sha256Hex(material);
}

function createMetrics(): DestineManagerMetrics {
  return {
    active: 0,
    queued: 0,
    peakActive: 0,
    peakQueued: 0,
    queuedInteractive: 0,
    queuedBackground: 0,
    activeInteractive: 0,
    activeBackground: 0,
    totalAttempts: 0,
    retriedAttempts: 0,
    dedupedRequests: 0,
    rateLimited429: 0,
    retryAfterHonored: 0,
    cooldownWaits: 0,
    cooldownMs: 0,
    authFailures: 0,
    timeouts: 0,
    deadlineExceeded: 0,
    queueOverflow: 0,
    networkErrors: 0,
    serverErrors: 0,
    byHost: {},
    lastError: null,
  };
}

/**
 * One upstream request shared by every caller with the same fingerprint. The controller
 * belongs to the manager, never to a caller, so a single caller's AbortSignal cannot
 * cancel work another caller still needs.
 */
interface SharedRequest {
  key: string;
  controller: AbortController;
  waiters: number;
  promise: Promise<BufferedResponse>;
}

export class DestineRequestManager {
  private config: DestineRequestManagerConfig;
  private readonly deps: DestineRequestManagerDeps;
  private global: Semaphore;
  private readonly hostSemaphores = new Map<string, Semaphore>();
  private readonly hostTotals = new Map<string, number>();
  private readonly inflight = new Map<string, SharedRequest>();
  /** Host-level pause after an upstream rate limit, so every waiter backs off together. */
  private readonly hostCooldownUntil = new Map<string, number>();
  private metrics = createMetrics();
  private activeCount = 0;
  private activeInteractive = 0;
  private activeBackground = 0;

  constructor(
    config: Partial<DestineRequestManagerConfig> = {},
    deps: Partial<DestineRequestManagerDeps> = {}
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.deps = { ...DEFAULT_DEPS, ...deps };
    this.global = new Semaphore(this.config.globalConcurrency, this.deps.now);
  }

  getConfig(): DestineRequestManagerConfig {
    return { ...this.config, retryStatuses: [...this.config.retryStatuses] };
  }

  getMetrics(): DestineManagerMetrics {
    const byHost: DestineManagerMetrics['byHost'] = {};
    for (const [host, semaphore] of this.hostSemaphores) {
      const queuedByPriority = semaphore.queueLengths();
      byHost[host] = {
        active: semaphore.activeCount,
        queued: semaphore.queueLength,
        queuedInteractive: queuedByPriority.interactive,
        queuedBackground: queuedByPriority.background,
        total: this.hostTotals.get(host) ?? 0,
      };
    }
    const globalQueues = this.global.queueLengths();
    return {
      ...this.metrics,
      active: this.activeCount,
      queued: this.global.queueLength,
      queuedInteractive: globalQueues.interactive,
      queuedBackground: globalQueues.background,
      activeInteractive: this.activeInteractive,
      activeBackground: this.activeBackground,
      byHost,
    };
  }

  /** Test/ops hook: clears single-flight state and counters. Must not be called while requests are active. */
  reset(config: Partial<DestineRequestManagerConfig> = {}): void {
    this.inflight.clear();
    this.hostCooldownUntil.clear();
    this.hostSemaphores.clear();
    this.hostTotals.clear();
    this.metrics = createMetrics();
    this.activeCount = 0;
    this.activeInteractive = 0;
    this.activeBackground = 0;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.global = new Semaphore(this.config.globalConcurrency, this.deps.now);
  }

  async request(
    url: string,
    init: RequestInit,
    fetchImpl: typeof fetch,
    timeoutMs: number,
    options: DestineRequestOptions = {}
  ): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    const context = getDestineOperationContext();
    const deadlineAt = context?.deadlineAt;
    this.assertDeadline(deadlineAt);

    // A request-scoped signal (client disconnect) behaves exactly like a caller signal:
    // it withdraws this caller only, never work other callers still need.
    const callerSignal = init.signal ?? context?.signal ?? undefined;

    const priority: DestinePriority = options.priority ?? context?.priority ?? 'interactive';

    const key = buildSingleFlightKey(method, url, init, fetchImpl, timeoutMs);
    if (key === null) {
      return this.toResponse(
        await this.execute(
          url,
          { ...init, signal: callerSignal },
          fetchImpl,
          timeoutMs,
          deadlineAt,
          options,
          priority
        )
      );
    }

    const shared = this.obtainSharedRequest(key, url, init, fetchImpl, timeoutMs, options, priority);
    return this.toResponse(await this.awaitSharedRequest(shared, callerSignal, deadlineAt));
  }

  private obtainSharedRequest(
    key: string,
    url: string,
    init: RequestInit,
    fetchImpl: typeof fetch,
    timeoutMs: number,
    options: DestineRequestOptions,
    priority: DestinePriority
  ): SharedRequest {
    const existing = this.inflight.get(key);
    if (existing) {
      this.metrics.dedupedRequests += 1;
      return existing;
    }

    const controller = new AbortController();
    const shared: SharedRequest = {
      key,
      controller,
      waiters: 0,
      // The shared request keeps the scheduling class of the caller that created it, but
      // not that caller's deadline: a deadline belongs to one caller, and the waiter layer
      // ends each caller at its own. Shared work stops when the last waiter leaves.
      promise: this.execute(
        url,
        { ...init, signal: controller.signal },
        fetchImpl,
        timeoutMs,
        undefined,
        options,
        priority
      ),
    };
    this.inflight.set(key, shared);
    // The upstream request may outlive every waiter; its rejection is handled here too.
    shared.promise
      .finally(() => {
        if (this.inflight.get(key) === shared) this.inflight.delete(key);
      })
      .catch(() => undefined);
    return shared;
  }

  /**
   * Waits for shared work while honouring this caller's own AbortSignal. Aborting detaches
   * only this caller; the upstream request is aborted once the last waiter has left, which
   * preserves single-caller cancellation without letting one caller cancel another.
   */
  private awaitSharedRequest(
    shared: SharedRequest,
    callerSignal: AbortSignal | undefined,
    deadlineAt: number | undefined
  ): Promise<BufferedResponse> {
    shared.waiters += 1;

    return new Promise<BufferedResponse>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let onAbort: () => void = () => undefined;

      const detach = () => {
        if (callerSignal) callerSignal.removeEventListener('abort', onAbort);
        if (timer) clearTimeout(timer);
      };

      const finish = (settle: () => void) => {
        if (settled) return;
        settled = true;
        detach();
        shared.waiters -= 1;
        settle();
      };

      // Withdrawing one caller never cancels work another caller still needs; the upstream
      // request is aborted only once the last waiter has left.
      const withdraw = (error: DestineRequestError) => {
        finish(() => {
          if (shared.waiters <= 0) {
            if (this.inflight.get(shared.key) === shared) this.inflight.delete(shared.key);
            shared.controller.abort();
          }
          reject(error);
        });
      };

      const onDeadline = () => {
        this.metrics.deadlineExceeded += 1;
        withdraw(
          new DestineRequestError(
            'deadline',
            'DestinE operation deadline exceeded while waiting for shared work.'
          )
        );
      };

      onAbort = () => withdraw(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));

      if (callerSignal) {
        callerSignal.addEventListener('abort', onAbort, { once: true });
        if (callerSignal.aborted) {
          onAbort();
          return;
        }
      }

      // Each caller stops waiting at its own deadline, so sharing never extends a budget.
      if (deadlineAt !== undefined) {
        const remaining = deadlineAt - this.deps.now();
        if (remaining <= 0) {
          onDeadline();
          return;
        }
        timer = setTimeout(onDeadline, remaining);
        timer.unref?.();
      }

      shared.promise.then(
        (value) => finish(() => resolve(value)),
        (error) => finish(() => reject(error))
      );
    });
  }

  private async execute(
    url: string,
    init: RequestInit,
    fetchImpl: typeof fetch,
    timeoutMs: number,
    deadlineAt: number | undefined,
    options: DestineRequestOptions,
    priority: DestinePriority
  ): Promise<BufferedResponse> {
    const host = safeHost(url);
    const signal = init.signal ?? undefined;
    let attempt = 0;
    // A request that already slept through a cooldown must not sleep the same window twice.
    let cooldownAcknowledgedUntil = 0;

    for (;;) {
      this.assertDeadline(deadlineAt);
      this.throwIfAborted(signal);
      const cooldownUntil = this.hostCooldownUntil.get(host) ?? 0;
      if (cooldownUntil > cooldownAcknowledgedUntil) {
        await this.waitForHostCooldown(host, deadlineAt, signal);
        cooldownAcknowledgedUntil = cooldownUntil;
      }

      if (
        this.global.activeCount >= this.config.globalConcurrency &&
        this.global.queueLength >= this.config.maxQueueSize
      ) {
        this.metrics.queueOverflow += 1;
        this.metrics.lastError = `queue-full ${safeTarget(url)}`;
        throw new DestineRequestError(
          'queue-full',
          `DestinE request queue is full (limit ${this.config.maxQueueSize}).`,
          { host }
        );
      }

      const hostSemaphore = this.hostSemaphore(host);
      await this.global.acquire(deadlineAt, signal, priority);
      try {
        await hostSemaphore.acquire(deadlineAt, signal, priority);
      } catch (error) {
        this.global.release();
        if (error instanceof DestineRequestError && error.kind === 'deadline') {
          this.metrics.deadlineExceeded += 1;
        }
        throw error;
      }

      // Cancelled after the slots were granted but before dispatch: return both slots.
      if (signal?.aborted) {
        hostSemaphore.release();
        this.global.release();
        throw new DestineRequestError('aborted', 'DestinE request aborted by caller.');
      }

      let response: BufferedResponse | null = null;
      let failure: DestineRequestError | null = null;

      try {
        this.enterActive(host, priority);
        this.metrics.totalAttempts += 1;
        response = await this.attempt(url, init, fetchImpl, timeoutMs, deadlineAt);
      } catch (error) {
        failure = this.normalizeError(error, host);
      } finally {
        this.exitActive(host, priority);
        hostSemaphore.release();
        // Slots are released before any backoff sleep so waiting work can proceed.
        this.global.release();
      }

      if (response) {
        options.onAttempt?.({ attempt, status: response.status });
        if (response.status === 429) this.metrics.rateLimited429 += 1;
        if (response.status === 401 || response.status === 403 || response.status === 426) {
          this.metrics.authFailures += 1;
        }

        if (!this.isRetryableStatus(response.status)) return response;

        if (response.status >= 500) this.metrics.serverErrors += 1;
        this.metrics.lastError = `HTTP ${response.status} ${safeTarget(url)}`;

        const retryAfterMs = parseRetryAfterHeader(
          response.headers['retry-after'] ?? null,
          this.deps.now()
        );
        const beyondCeiling =
          retryAfterMs !== null && retryAfterMs > this.config.maxRetryAfterMs;

        // Every rate limit pauses the host, including the ones we will not retry: the
        // cooldown belongs to the host, not to this request's remaining retry budget.
        if (response.status === 429 || response.status === 503) {
          this.extendHostCooldown(
            host,
            beyondCeiling
              ? this.config.maxRetryAfterMs
              : retryAfterMs ?? this.backoffMs(attempt)
          );
        }

        if (beyondCeiling || attempt >= this.config.maxRetries) return response;

        const waitMs = retryAfterMs ?? this.backoffMs(attempt);
        if (retryAfterMs !== null) this.metrics.retryAfterHonored += 1;
        await this.sleepFor(waitMs, deadlineAt, url, signal);
        // This request already slept the window, so it must not sleep it again.
        cooldownAcknowledgedUntil = this.hostCooldownUntil.get(host) ?? 0;
        attempt += 1;
        this.metrics.retriedAttempts += 1;
        continue;
      }

      const error = failure ?? new DestineRequestError('network', 'DestinE request failed.', { host });
      options.onAttempt?.({ attempt, status: null, error: error.kind });
      this.metrics.lastError = `${error.kind} ${safeTarget(url)}`;

      if (error.kind === 'deadline') this.metrics.deadlineExceeded += 1;
      if (error.kind === 'timeout') this.metrics.timeouts += 1;
      if (error.kind === 'network') this.metrics.networkErrors += 1;

      if (error.kind === 'deadline' || error.kind === 'aborted' || error.kind === 'queue-full') {
        throw error;
      }

      if (attempt >= this.config.maxRetries) throw error;
      await this.sleepFor(this.backoffMs(attempt), deadlineAt, url, signal);
      attempt += 1;
      this.metrics.retriedAttempts += 1;
    }
  }

  private async attempt(
    url: string,
    init: RequestInit,
    fetchImpl: typeof fetch,
    timeoutMs: number,
    deadlineAt: number | undefined
  ): Promise<BufferedResponse> {
    if (init.signal?.aborted) {
      throw new DestineRequestError('aborted', 'DestinE request aborted by caller.');
    }
    const nowMs = this.deps.now();
    const timeoutAt = nowMs + timeoutMs;
    const abortAt = deadlineAt !== undefined ? Math.min(timeoutAt, deadlineAt) : timeoutAt;
    const deadlineFirst = deadlineAt !== undefined && deadlineAt <= timeoutAt;
    const budget = abortAt - nowMs;

    if (budget <= 0) {
      throw new DestineRequestError('deadline', 'DestinE operation deadline exceeded before dispatch.');
    }

    const controller = new AbortController();
    const callerSignal = init.signal;
    let abortReason: 'timeout' | 'deadline' | 'caller' | null = null;
    let abortTimer: NodeJS.Timeout | undefined;
    let callerAbortListener: (() => void) | undefined;

    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortTimer = setTimeout(() => {
        abortReason = deadlineFirst ? 'deadline' : 'timeout';
        controller.abort();
        reject(
          abortReason === 'deadline'
            ? new DestineRequestError('deadline', 'DestinE operation deadline exceeded during request.')
            : new DestineRequestError('timeout', 'DestinE request timed out.')
        );
      }, Math.max(0, budget));
      abortTimer.unref?.();

      if (callerSignal) {
        callerAbortListener = () => {
          if (abortReason === null) abortReason = 'caller';
          controller.abort();
          reject(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));
        };
        if (callerSignal.aborted) callerAbortListener();
        else callerSignal.addEventListener('abort', callerAbortListener, { once: true });
      }
    });
    // A settled race leaves this promise pending; swallow any late abort rejection.
    abortPromise.catch(() => undefined);

    const fetchPromise = fetchImpl(url, { ...init, signal: controller.signal });
    fetchPromise.catch(() => undefined);

    try {
      const response = await Promise.race([fetchPromise, abortPromise]);
      const body = Buffer.from(await response.arrayBuffer());
      return {
        status: response.status,
        statusText: response.statusText,
        headers: collectHeaders(response.headers),
        body,
      };
    } catch (error) {
      if (abortReason === 'deadline') {
        throw new DestineRequestError('deadline', 'DestinE operation deadline exceeded during request.');
      }
      if (abortReason === 'timeout') {
        throw new DestineRequestError('timeout', 'DestinE request timed out.');
      }
      if (abortReason === 'caller') {
        throw new DestineRequestError('aborted', 'DestinE request aborted by caller.');
      }
      throw error;
    } finally {
      if (abortTimer) clearTimeout(abortTimer);
      if (callerSignal && callerAbortListener) {
        callerSignal.removeEventListener('abort', callerAbortListener);
      }
    }
  }

  private normalizeError(error: unknown, host: string): DestineRequestError {
    if (error instanceof DestineRequestError) return error;
    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        return new DestineRequestError('timeout', 'DestinE request aborted.', { host });
      }
      return new DestineRequestError('network', `DestinE network failure: ${error.name}`, { host });
    }
    return new DestineRequestError('network', 'DestinE network failure.', { host });
  }

  private isRetryableStatus(status: number): boolean {
    return this.config.retryStatuses.includes(status);
  }

  private backoffMs(attempt: number): number {
    const exponential = this.config.initialRetryDelayMs * 2 ** attempt;
    const capped = Math.min(this.config.maxBackoffMs, exponential);
    const jitter = 0.8 + this.deps.random() * 0.4;
    return Math.max(0, Math.round(capped * jitter));
  }

  private extendHostCooldown(host: string, waitMs: number): void {
    const until = this.deps.now() + Math.max(0, waitMs);
    const current = this.hostCooldownUntil.get(host) ?? 0;
    if (until > current) this.hostCooldownUntil.set(host, until);
  }

  /** True while the host is paused after a rate limit. Exposed for diagnostics. */
  hostCooldownRemainingMs(host: string): number {
    const until = this.hostCooldownUntil.get(host) ?? 0;
    return Math.max(0, until - this.deps.now());
  }

  /**
   * Every waiter for a cooled-down host sleeps the same window instead of each one
   * discovering the limit on its own, which turns a 429 burst into a single pause.
   */
  private async waitForHostCooldown(
    host: string,
    deadlineAt: number | undefined,
    signal: AbortSignal | undefined
  ): Promise<void> {
    const remaining = this.hostCooldownRemainingMs(host);
    if (remaining <= 0) return;
    this.metrics.cooldownWaits += 1;
    this.metrics.cooldownMs += remaining;
    await this.sleepFor(remaining, deadlineAt, `cooldown:${host}`, signal);
  }

  private throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
      throw new DestineRequestError('aborted', 'DestinE request aborted by caller.');
    }
  }

  /** Sleeps unless the manager-owned signal aborts first, so retries stop immediately. */
  private sleepWithAbort(waitMs: number, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) return this.deps.sleep(waitMs);
    if (signal.aborted) {
      return Promise.reject(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(new DestineRequestError('aborted', 'DestinE request aborted by caller.'));
      };
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        fn();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.deps.sleep(waitMs).then(
        () => settle(resolve),
        (error) => settle(() => reject(error))
      );
    });
  }

  private async sleepFor(
    waitMs: number,
    deadlineAt: number | undefined,
    url: string,
    signal?: AbortSignal
  ): Promise<void> {
    if (deadlineAt !== undefined) {
      const remaining = deadlineAt - this.deps.now();
      if (remaining <= 0 || waitMs > remaining) {
        this.metrics.deadlineExceeded += 1;
        this.metrics.lastError = `deadline ${safeTarget(url)}`;
        throw new DestineRequestError(
          'deadline',
          'DestinE operation deadline exceeded before retry.',
          { host: safeHost(url) }
        );
      }
    }
    if (waitMs > 0) await this.sleepWithAbort(waitMs, signal);
  }

  private assertDeadline(deadlineAt: number | undefined): void {
    if (deadlineAt === undefined) return;
    if (this.deps.now() >= deadlineAt) {
      this.metrics.deadlineExceeded += 1;
      throw new DestineRequestError('deadline', 'DestinE operation deadline exceeded.');
    }
  }

  private hostSemaphore(host: string): Semaphore {
    const existing = this.hostSemaphores.get(host);
    if (existing) return existing;
    const created = new Semaphore(this.config.perHostConcurrency, this.deps.now);
    this.hostSemaphores.set(host, created);
    return created;
  }

  private enterActive(host: string, priority: DestinePriority): void {
    this.activeCount += 1;
    if (priority === 'background') this.activeBackground += 1;
    else this.activeInteractive += 1;
    this.metrics.peakActive = Math.max(this.metrics.peakActive, this.activeCount);
    this.metrics.peakQueued = Math.max(this.metrics.peakQueued, this.global.queueLength);
    this.hostTotals.set(host, (this.hostTotals.get(host) ?? 0) + 1);
  }

  private exitActive(_host: string, priority: DestinePriority): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    if (priority === 'background') {
      this.activeBackground = Math.max(0, this.activeBackground - 1);
    } else {
      this.activeInteractive = Math.max(0, this.activeInteractive - 1);
    }
  }

  private toResponse(buffered: BufferedResponse): Response {
    const nullBody = buffered.status === 204 || buffered.status === 205 || buffered.status === 304;
    const body = nullBody
      ? null
      : new Uint8Array(
          buffered.body.buffer as ArrayBuffer,
          buffered.body.byteOffset,
          buffered.body.byteLength
        );
    return new Response(body, {
      status: buffered.status,
      statusText: buffered.statusText,
      headers: buffered.headers,
    });
  }
}

export interface DestineOperationContext {
  operationId: string;
  deadlineAt: number;
  /** Aborted when the HTTP client disconnects before the response is written. */
  signal?: AbortSignal;
  /** Scheduling class for upstream work started by this operation. */
  priority: DestinePriority;
}

const operationStorage = new AsyncLocalStorage<DestineOperationContext>();
let operationCounter = 0;

export function getDestineOperationContext(): DestineOperationContext | undefined {
  return operationStorage.getStore();
}

export function runWithDestineDeadline<T>(
  deadlineMs: number,
  fn: () => T,
  signal?: AbortSignal,
  priority: DestinePriority = 'interactive'
): T {
  const nowMs = Date.now();
  operationCounter += 1;
  const context: DestineOperationContext = {
    operationId: `op_${nowMs.toString(36)}_${operationCounter.toString(36)}`,
    deadlineAt: nowMs + Math.max(1, deadlineMs),
    signal,
    priority,
  };
  return operationStorage.run(context, fn);
}

/**
 * Installs the per-request operation deadline and cancellation signal consumed by the
 * request manager. The signal aborts only when the client disconnects before the response
 * has been written; a response that completes normally never cancels upstream work.
 */
export function destineDeadline(
  deadlineMs: number,
  options: { priority?: DestinePriority } = {}
): RequestHandler {
  const priority = options.priority ?? 'interactive';
  return (_req: ExpressRequest, res: ExpressResponse, next: NextFunction): void => {
    const controller = new AbortController();
    const onClose = (): void => {
      if (!res.writableFinished) controller.abort();
    };
    const onFinish = (): void => {
      res.off('close', onClose);
    };
    res.once('close', onClose);
    res.once('finish', onFinish);
    runWithDestineDeadline(deadlineMs, () => next(), controller.signal, priority);
  };
}

export const destineRequestManager = new DestineRequestManager(readDestineRequestManagerConfig());

export function getDestineManagerMetrics(): DestineManagerMetrics {
  return destineRequestManager.getMetrics();
}

export function resetDestineRequestManager(
  config: Partial<DestineRequestManagerConfig> = readDestineRequestManagerConfig()
): void {
  destineRequestManager.reset(config);
}

/**
 * This module is evaluated before server.ts loads .env/.env.local, so the singleton is
 * constructed with defaults. Startup must call this once configuration is available.
 * Safe only while idle (no in-flight requests), which is the case during boot.
 */
export function reloadDestineRequestManagerConfig(
  config: Partial<DestineRequestManagerConfig> = readDestineRequestManagerConfig()
): void {
  destineRequestManager.reset(config);
}
