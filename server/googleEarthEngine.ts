import fs from 'node:fs';
import eeModule from '@google/earthengine';
import type { GoogleEarthEngineConfigSummary } from '../src/types/gcdtp.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type EeApi = any;

const EE_SCOPE = 'https://www.googleapis.com/auth/earthengine.readonly';
const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

const DEFAULT_INIT_TIMEOUT_MS = 15_000;
const DEFAULT_TASK_TIMEOUT_MS = 30_000;
const MAX_CONCURRENT_EE_TASKS = 2;

export interface ServiceAccountKeyObject {
  type?: string;
  project_id?: string;
  private_key_id?: string;
  private_key: string;
  client_email: string;
  client_id?: string;
  token_uri?: string;
}

export interface MetadataTokenResponse {
  access_token: string;
  expires_in?: number;
  token_type?: string;
}

export interface EarthEngineDeps {
  ee?: EeApi;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  initTimeoutMs?: number;
}

export interface EarthEngineProbeResult {
  ok: boolean;
  configured: boolean;
  authenticated: boolean;
  authMode: 'service-account' | 'adc-metadata' | 'unconfigured';
  projectId: string | null;
  status: 'unavailable' | 'configured' | 'authenticated' | 'error';
  latencyMs: number;
  error: string | null;
}

export interface DatasetAccessProbeResult {
  datasetId: string;
  accessible: boolean;
  status: 'unavailable' | 'configured' | 'authenticated' | 'live' | 'error';
  countOrBands: number | null;
  latencyMs: number;
  error: string | null;
}

export class EarthEngineConfigError extends Error {
  readonly code = 'GEE_NOT_CONFIGURED';
}

export class EarthEngineAuthError extends Error {
  readonly code = 'GEE_AUTH_FAILED';
}

export class EarthEngineTimeoutError extends Error {
  readonly code = 'GEE_TIMEOUT';
}

let initializedState: {
  projectId: string;
  authMode: 'service-account' | 'adc-metadata';
  ee: EeApi;
} | null = null;
let inFlightInit: Promise<{
  projectId: string;
  authMode: 'service-account' | 'adc-metadata';
  ee: EeApi;
}> | null = null;

let activeTaskCount = 0;
const taskWaitQueue: Array<() => void> = [];

export function resetEarthEngineStateForTests(): void {
  initializedState = null;
  inFlightInit = null;
  activeTaskCount = 0;
  taskWaitQueue.length = 0;
}

function getDefaultEe(): EeApi {
  const mod = eeModule as { default?: EeApi };
  return mod?.default ?? mod;
}

export function sanitizeEarthEngineError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Earth Engine operation failed');
  return raw
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/"private_key"\s*:\s*"[^"]*"/g, '"private_key":"[REDACTED]"')
    .trim();
}

function resolveProjectId(env: NodeJS.ProcessEnv): string | null {
  const explicit = env.GOOGLE_EARTH_ENGINE_PROJECT?.trim();
  if (explicit) return explicit;
  const gcp = env.GOOGLE_CLOUD_PROJECT?.trim();
  return gcp || null;
}

function parseServiceAccountFromEnv(env: NodeJS.ProcessEnv): {
  key: ServiceAccountKeyObject | null;
  parseError: string | null;
} {
  const rawJsonEnv = env.GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJsonEnv) {
    try {
      const decoded = rawJsonEnv.startsWith('{')
        ? rawJsonEnv
        : Buffer.from(rawJsonEnv, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded) as Partial<ServiceAccountKeyObject>;
      if (parsed.client_email && parsed.private_key) {
        return {
          key: {
            ...parsed,
            client_email: parsed.client_email.trim(),
            private_key: parsed.private_key.replace(/\\n/g, '\n'),
          },
          parseError: null,
        };
      }
      return {
        key: null,
        parseError: 'GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.',
      };
    } catch {
      return {
        key: null,
        parseError: 'GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON is not valid JSON or base64-JSON.',
      };
    }
  }

  const email = env.GOOGLE_EARTH_ENGINE_CLIENT_EMAIL?.trim();
  const privateKey = env.GOOGLE_EARTH_ENGINE_PRIVATE_KEY?.trim();
  if (email && privateKey) {
    return {
      key: {
        type: 'service_account',
        client_email: email,
        private_key: privateKey.replace(/\\n/g, '\n'),
      },
      parseError: null,
    };
  }

  const gacPath = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (gacPath && fs.existsSync(gacPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(gacPath, 'utf8')) as Partial<ServiceAccountKeyObject>;
      if (parsed.client_email && parsed.private_key) {
        return {
          key: {
            ...parsed,
            client_email: parsed.client_email.trim(),
            private_key: parsed.private_key.replace(/\\n/g, '\n'),
          },
          parseError: null,
        };
      }
    } catch {
      return {
        key: null,
        parseError: 'GOOGLE_APPLICATION_CREDENTIALS file could not be parsed as a service account JSON.',
      };
    }
  }

  return { key: null, parseError: null };
}

function isMetadataServerEnabled(env: NodeJS.ProcessEnv): boolean {
  if (env.GOOGLE_EARTH_ENGINE_USE_METADATA_SERVER === 'true') return true;
  if (env.GOOGLE_EARTH_ENGINE_USE_METADATA_SERVER === 'false') return false;
  return Boolean(env.K_SERVICE?.trim());
}

export function getEarthEngineConfigSummary(
  env: NodeJS.ProcessEnv = process.env
): GoogleEarthEngineConfigSummary {
  const projectId = resolveProjectId(env);
  if (!projectId) {
    return {
      configured: false,
      authMode: 'unconfigured',
      projectId: null,
      reason: 'GOOGLE_EARTH_ENGINE_PROJECT (or GOOGLE_CLOUD_PROJECT) is not set on the server.',
    };
  }

  const { key, parseError } = parseServiceAccountFromEnv(env);
  if (parseError) {
    return {
      configured: false,
      authMode: 'unconfigured',
      projectId,
      reason: parseError,
    };
  }
  if (key) {
    return {
      configured: true,
      authMode: 'service-account',
      projectId,
      reason: null,
    };
  }

  if (isMetadataServerEnabled(env)) {
    return {
      configured: true,
      authMode: 'adc-metadata',
      projectId,
      reason: null,
    };
  }

  return {
    configured: false,
    authMode: 'unconfigured',
    projectId,
    reason:
      'No server-side Earth Engine credentials found (set GOOGLE_EARTH_ENGINE_SERVICE_ACCOUNT_JSON or enable Cloud Run metadata auth via GOOGLE_EARTH_ENGINE_USE_METADATA_SERVER=true).',
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let tid: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    tid = setTimeout(() => {
      reject(new EarthEngineTimeoutError(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (tid) clearTimeout(tid);
  }
}

async function fetchMetadataAccessToken(fetchImpl: typeof fetch): Promise<MetadataTokenResponse> {
  const url = `${METADATA_TOKEN_URL}?scopes=${encodeURIComponent(EE_SCOPE)}`;
  const res = await fetchImpl(url, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new EarthEngineAuthError(`GCP metadata token server returned HTTP ${res.status}.`);
  }
  const json = (await res.json()) as Partial<MetadataTokenResponse>;
  if (!json.access_token || typeof json.access_token !== 'string') {
    throw new EarthEngineAuthError('GCP metadata server response did not contain an access_token.');
  }
  return {
    access_token: json.access_token,
    expires_in: typeof json.expires_in === 'number' && Number.isFinite(json.expires_in) ? json.expires_in : 3600,
    token_type: json.token_type || 'Bearer',
  };
}

async function authenticateAndInitializeEe(
  ee: EeApi,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  initTimeoutMs: number
): Promise<{ projectId: string; authMode: 'service-account' | 'adc-metadata'; ee: EeApi }> {
  const summary = getEarthEngineConfigSummary(env);
  if (!summary.configured || !summary.projectId) {
    throw new EarthEngineConfigError(
      summary.reason || 'Google Earth Engine is not configured on the server.'
    );
  }

  const projectId = summary.projectId;
  const { key } = parseServiceAccountFromEnv(env);

  if (summary.authMode === 'service-account' && key) {
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        ee.data.authenticateViaPrivateKey(
          key,
          () => resolve(),
          (authErr: unknown) => reject(new EarthEngineAuthError(sanitizeEarthEngineError(authErr))),
          undefined
        );
      }),
      initTimeoutMs,
      'Earth Engine service-account authentication'
    );
  } else {
    const token = await withTimeout(
      fetchMetadataAccessToken(fetchImpl),
      initTimeoutMs,
      'Cloud Run metadata token fetch'
    );

    if (typeof ee.data.setAuthTokenRefresher === 'function') {
      ee.data.setAuthTokenRefresher(
        (_authArgs: unknown, callback: (tokenResult: Record<string, unknown>) => void) => {
          void fetchMetadataAccessToken(fetchImpl)
            .then((fresh) => {
              callback({
                access_token: fresh.access_token,
                token_type: fresh.token_type || 'Bearer',
                expires_in: fresh.expires_in || 3600,
              });
            })
            .catch((err) => {
              callback({ error: sanitizeEarthEngineError(err) });
            });
        }
      );
    }

    await withTimeout(
      new Promise<void>((resolve) => {
        ee.data.setAuthToken(
          '',
          token.token_type || 'Bearer',
          token.access_token,
          token.expires_in || 3600,
          undefined,
          () => resolve(),
          false
        );
      }),
      initTimeoutMs,
      'Earth Engine metadata token registration'
    );
  }

  await withTimeout(
    new Promise<void>((resolve, reject) => {
      ee.initialize(
        null,
        null,
        () => resolve(),
        (initErr: unknown) => reject(new EarthEngineAuthError(sanitizeEarthEngineError(initErr))),
        null,
        projectId
      );
    }),
    initTimeoutMs,
    'Earth Engine client initialization'
  );

  return { projectId, authMode: summary.authMode === 'service-account' ? 'service-account' : 'adc-metadata', ee };
}

export async function ensureEarthEngineInitialized(
  deps?: EarthEngineDeps
): Promise<{ projectId: string; authMode: 'service-account' | 'adc-metadata'; ee: EeApi }> {
  const usingCustomDeps = Boolean(deps?.ee || deps?.env || deps?.fetchImpl);
  if (!usingCustomDeps && initializedState) {
    return initializedState;
  }
  if (!usingCustomDeps && inFlightInit) {
    return inFlightInit;
  }

  const ee = deps?.ee ?? getDefaultEe();
  const env = deps?.env ?? process.env;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const initTimeoutMs = deps?.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;

  const runner = authenticateAndInitializeEe(ee, env, fetchImpl, initTimeoutMs).then((res) => {
    if (!usingCustomDeps) {
      initializedState = res;
    }
    return res;
  });

  if (!usingCustomDeps) {
    inFlightInit = runner.finally(() => {
      inFlightInit = null;
    });
    return inFlightInit;
  }

  return runner;
}

async function acquireConcurrencySlot(): Promise<void> {
  if (activeTaskCount < MAX_CONCURRENT_EE_TASKS) {
    activeTaskCount += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    taskWaitQueue.push(() => {
      activeTaskCount += 1;
      resolve();
    });
  });
}

function releaseConcurrencySlot(): void {
  activeTaskCount = Math.max(0, activeTaskCount - 1);
  const next = taskWaitQueue.shift();
  if (next) next();
}

export async function evaluateEeObject<T = unknown>(
  eeObj: unknown,
  options?: { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TASK_TIMEOUT_MS;
  const target = eeObj as {
    evaluate?: (cb: (val: T, err?: string) => void) => void;
    getInfo?: (cb?: (val: T, err?: string) => void) => T;
  };

  if (target && typeof target.evaluate === 'function') {
    return withTimeout(
      new Promise<T>((resolve, reject) => {
        target.evaluate!((val: T, err?: string) => {
          if (err) {
            reject(new Error(sanitizeEarthEngineError(err)));
            return;
          }
          resolve(val);
        });
      }),
      timeoutMs,
      'Earth Engine evaluation'
    );
  }

  throw new Error('Invalid Earth Engine computable object (missing .evaluate).');
}

export async function runEarthEngineTask<T>(
  task: (ee: EeApi, ctx: { projectId: string; authMode: 'service-account' | 'adc-metadata' }) => Promise<T>,
  options?: { timeoutMs?: number; deps?: EarthEngineDeps }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TASK_TIMEOUT_MS;
  const init = await ensureEarthEngineInitialized(options?.deps);

  await acquireConcurrencySlot();
  try {
    return await withTimeout(
      task(init.ee, { projectId: init.projectId, authMode: init.authMode }),
      timeoutMs,
      'Earth Engine request'
    );
  } catch (err) {
    if (err instanceof EarthEngineConfigError || err instanceof EarthEngineAuthError || err instanceof EarthEngineTimeoutError) {
      throw err;
    }
    throw new Error(sanitizeEarthEngineError(err));
  } finally {
    releaseConcurrencySlot();
  }
}

export async function checkEarthEngineHealth(deps?: EarthEngineDeps): Promise<EarthEngineProbeResult> {
  const startedMs = Date.now();
  const env = deps?.env ?? process.env;
  const summary = getEarthEngineConfigSummary(env);

  if (!summary.configured) {
    return {
      ok: false,
      configured: false,
      authenticated: false,
      authMode: 'unconfigured',
      projectId: summary.projectId,
      status: 'unavailable',
      latencyMs: Date.now() - startedMs,
      error: summary.reason,
    };
  }

  try {
    const val = await runEarthEngineTask(
      async (ee) => evaluateEeObject<number>(ee.Number(1).add(1), { timeoutMs: 15_000 }),
      { timeoutMs: 18_000, deps }
    );
    if (val !== 2) {
      throw new Error(`Unexpected Earth Engine healthcheck response (${String(val)}).`);
    }
    return {
      ok: true,
      configured: true,
      authenticated: true,
      authMode: summary.authMode,
      projectId: summary.projectId,
      status: 'authenticated',
      latencyMs: Date.now() - startedMs,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      authenticated: false,
      authMode: summary.authMode,
      projectId: summary.projectId,
      status: err instanceof EarthEngineConfigError ? 'unavailable' : 'error',
      latencyMs: Date.now() - startedMs,
      error: sanitizeEarthEngineError(err),
    };
  }
}

export async function checkDatasetAccessibility(
  datasetId: string,
  options?: {
    checkType?: 'imageCollection' | 'image';
    deps?: EarthEngineDeps;
  }
): Promise<DatasetAccessProbeResult> {
  const startedMs = Date.now();
  const env = options?.deps?.env ?? process.env;
  const summary = getEarthEngineConfigSummary(env);

  if (!summary.configured) {
    return {
      datasetId,
      accessible: false,
      status: 'unavailable',
      countOrBands: null,
      latencyMs: Date.now() - startedMs,
      error: summary.reason,
    };
  }

  try {
    const countOrBands = await runEarthEngineTask<number>(
      async (ee) => {
        if (options?.checkType === 'image') {
          const bandNames = ee.Image(datasetId).bandNames().size();
          return Number(await evaluateEeObject<number>(bandNames, { timeoutMs: 15_000 }));
        }
        // Lightweight single-item presence check with small Gaborone probe box
        const probeBox = ee.Geometry.Rectangle([25.85, -24.78, 25.95, -24.68]);
        const colSize = ee.ImageCollection(datasetId).filterBounds(probeBox).limit(1).size();
        return Number(await evaluateEeObject<number>(colSize, { timeoutMs: 15_000 }));
      },
      { timeoutMs: 20_000, deps: options?.deps }
    );

    return {
      datasetId,
      accessible: true,
      status: 'authenticated',
      countOrBands: Number.isFinite(countOrBands) ? countOrBands : null,
      latencyMs: Date.now() - startedMs,
      error: null,
    };
  } catch (err) {
    return {
      datasetId,
      accessible: false,
      status: 'error',
      countOrBands: null,
      latencyMs: Date.now() - startedMs,
      error: sanitizeEarthEngineError(err),
    };
  }
}
