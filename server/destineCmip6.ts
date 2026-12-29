import zlib from 'node:zlib';
import type {
  Cmip6AnnualPoint,
  Cmip6CatalogPayload,
  Cmip6DataQuality,
  Cmip6DataQualityStatus,
  Cmip6EnsembleModelMember,
  Cmip6EnsemblePayload,
  Cmip6EnsembleRejection,
  Cmip6ExtractionPayload,
  Cmip6ModelInfo,
  Cmip6PeriodSummary,
  Cmip6VariableQuality,
} from '../src/types/gcdtp.ts';
import {
  DESTINE_API_DOMAIN,
  buildDestineAuthHeader,
  decodeBloscZstdBlock,
  fetchWithTimeout,
  getDestineApiKey,
  recordDestineRequestSuccess,
} from './destineEdh.ts';

interface StaticCmip6ModelSpec {
  modelId: string;
  title: string;
  historicalItemId: string;
  scenarioItemId: string;
  gridLabel: string;
  nativeResolution: string;
  defaultSsps: string[];
  defaultVars: string[];
}

export const CMIP6_MODEL_SPECS: StaticCmip6ModelSpec[] = [
  {
    modelId: 'EC-Earth3-CC',
    title: 'EC-Earth3-CC (EC-Earth Consortium)',
    historicalItemId: 'EC-Earth3-CC-historical-r1i1p1f1-day-gr',
    scenarioItemId: 'EC-Earth3-CC-ScenarioMIP-r1i1p1f1-day-gr',
    gridLabel: 'gr (~0.70°)',
    nativeResolution: '~0.70° × 0.70° (~78 km at Botswana latitude)',
    defaultSsps: ['ssp245', 'ssp585'],
    defaultVars: ['tas', 'tasmax', 'tasmin', 'pr', 'rsds', 'hurs', 'sfcWindmax'],
  },
  {
    modelId: 'DKRZ-MPI-ESM1-2-HR',
    title: 'MPI-ESM1-2-HR (Max Planck Institute)',
    historicalItemId: 'DKRZ-MPI-ESM1-2-HR-historical-r1i1p1f1-day-gn',
    scenarioItemId: 'DKRZ-MPI-ESM1-2-HR-ScenarioMIP-r1i1p1f1-day-gn',
    gridLabel: 'gn (~0.94°)',
    nativeResolution: '~0.94° × 0.94° (~100 km at Botswana latitude)',
    defaultSsps: ['ssp126', 'ssp245', 'ssp370', 'ssp585'],
    defaultVars: ['tas', 'tasmax', 'tasmin', 'pr', 'rsds', 'hurs', 'sfcWind', 'sfcWindmax'],
  },
  {
    modelId: 'NCC-NorESM2-MM',
    title: 'NorESM2-MM (Norwegian Climate Centre)',
    historicalItemId: 'NCC-NorESM2-MM-historical-r1i1p1f1-day-gn',
    scenarioItemId: 'NCC-NorESM2-MM-ScenarioMIP-r1i1p1f1-day-gn',
    gridLabel: 'gn (~0.94°×1.25°)',
    nativeResolution: '~0.94° × 1.25° (~115 km at Botswana latitude)',
    defaultSsps: ['ssp126', 'ssp245', 'ssp370'],
    defaultVars: ['tas', 'tasmax', 'tasmin', 'pr', 'rsds', 'hurs', 'sfcWind'],
  },
  {
    modelId: 'IPSL-CM6A-LR',
    title: 'IPSL-CM6A-LR (Institut Pierre-Simon Laplace)',
    historicalItemId: 'IPSL-CM6A-LR-historical-r1i1p1f1-day-gr',
    scenarioItemId: 'IPSL-CM6A-LR-ScenarioMIP-r1i1p1f1-day-gr',
    gridLabel: 'gr (1.27°×2.50°)',
    nativeResolution: '1.27° × 2.50° (~185 km at Botswana latitude)',
    defaultSsps: ['ssp119', 'ssp126', 'ssp245', 'ssp370', 'ssp434', 'ssp460', 'ssp585'],
    defaultVars: ['tas', 'tasmax', 'tasmin', 'pr', 'rsds', 'hurs', 'sfcWind', 'sfcWindmax'],
  },
  {
    modelId: 'CMCC-CM2-SR5',
    title: 'CMCC-CM2-SR5 (CMCC Italy)',
    historicalItemId: 'CMCC-CM2-SR5-historical-r1i1p1f1-day-gn',
    scenarioItemId: 'CMCC-CM2-SR5-ScenarioMIP-r1i1p1f1-day-gn',
    gridLabel: 'gn (~0.94°×1.25°)',
    nativeResolution: '~0.94° × 1.25° (~115 km at Botswana latitude)',
    defaultSsps: ['ssp126', 'ssp245', 'ssp370', 'ssp585'],
    defaultVars: ['tas', 'pr', 'rsds', 'hurs', 'sfcWind', 'sfcWindmax'],
  },
  {
    modelId: 'NCAR-CESM2',
    title: 'CESM2 (NCAR)',
    historicalItemId: 'NCAR-CESM2-historical-r1i1p1f1-day-gn',
    scenarioItemId: 'NCAR-CESM2-ScenarioMIP-r10i1p1f1-day-gn',
    gridLabel: 'gn (~0.94°×1.25°)',
    nativeResolution: '~0.94° × 1.25° (~115 km at Botswana latitude)',
    defaultSsps: ['ssp126', 'ssp245', 'ssp370', 'ssp585'],
    defaultVars: ['pr', 'sfcWind', 'tas'],
  },
];

export type Cmip6ErrorKind = 'entitlement' | 'unavailable' | 'invalid' | 'incomplete';

/** Structured extraction failure so routes can report why a dataset is unusable. */
export class Cmip6DataError extends Error {
  readonly kind: Cmip6ErrorKind;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(kind: Cmip6ErrorKind, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'Cmip6DataError';
    this.kind = kind;
    this.code = code;
    this.details = details;
  }

  toPayload(): { error: string; code: string; kind: Cmip6ErrorKind; details: Record<string, unknown> } {
    return { error: this.message, code: this.code, kind: this.kind, details: this.details };
  }
}

interface Cmip6VariableSpec {
  units: string;
  plausible: [number, number];
  required: boolean;
}

/**
 * Physical ranges are deliberately wide: they reject sentinel/fill values and unit
 * confusion (for example pr expressed in mm/day) without second-guessing model physics.
 */
const CMIP6_VARIABLE_SPECS: Record<string, Cmip6VariableSpec> = {
  tas: { units: 'K', plausible: [150, 350], required: true },
  tasmax: { units: 'K', plausible: [150, 360], required: false },
  pr: { units: 'kg m-2 s-1', plausible: [0, 0.1], required: true },
  rsds: { units: 'W m-2', plausible: [0, 700], required: false },
  hurs: { units: '%', plausible: [0, 100], required: false },
  sfcWind: { units: 'm s-1', plausible: [0, 80], required: false },
  sfcWindmax: { units: 'm s-1', plausible: [0, 100], required: false },
};

export const CMIP6_CORE_VARIABLES = Object.entries(CMIP6_VARIABLE_SPECS)
  .filter(([, spec]) => spec.required)
  .map(([name]) => name);

function normalizeUnits(units: string | undefined): string {
  return String(units ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function unitsMatch(actual: string | undefined, expected: string): boolean {
  return normalizeUnits(actual) === normalizeUnits(expected);
}

interface Cmip6ChunkFailure {
  chunkIndex: number;
  reason: 'http' | 'decode' | 'empty';
  status?: number;
}

interface Cmip6ChunkReadResult {
  byYear: Map<number, number[]>;
  requestedChunks: number;
  loadedChunks: number;
  failures: Cmip6ChunkFailure[];
  rejectedSamples: number;
  unitMismatch: string | null;
}

function describeFailure(failure: Cmip6ChunkFailure): string {
  if (failure.reason === 'http') return `chunk ${failure.chunkIndex}: HTTP ${failure.status ?? 'error'}`;
  if (failure.reason === 'decode') return `chunk ${failure.chunkIndex}: undecodable payload`;
  return `chunk ${failure.chunkIndex}: empty payload`;
}

function variableQuality(
  variable: string,
  result: Cmip6ChunkReadResult,
  units: string
): Cmip6VariableQuality {
  const failureReasons = result.failures.map(describeFailure);
  if (result.unitMismatch) failureReasons.push(result.unitMismatch);
  return {
    variable,
    units,
    requestedChunks: result.requestedChunks,
    loadedChunks: result.loadedChunks,
    failedChunks: result.failures.length,
    yearsRetrieved: result.byYear.size,
    rejectedSamples: result.rejectedSamples,
    complete:
      result.unitMismatch === null &&
      result.failures.length === 0 &&
      result.rejectedSamples === 0 &&
      result.byYear.size > 0,
    failureReasons,
  };
}

/** Classifies why a variable yielded no usable data. */
function classifyFailure(results: Cmip6ChunkReadResult[]): Cmip6ErrorKind {
  const all = results.flatMap((r) => r.failures);
  if (results.some((r) => r.unitMismatch)) return 'invalid';
  const httpFailures = all.filter((f) => f.reason === 'http');
  if (httpFailures.length > 0) {
    const authOnly = httpFailures.every((f) => f.status === 401 || f.status === 403);
    return authOnly ? 'entitlement' : 'unavailable';
  }
  if (all.some((f) => f.reason === 'decode')) return 'invalid';
  return results.some((r) => r.rejectedSamples > 0) ? 'invalid' : 'incomplete';
}

interface Cmip6StoreMeta {
  zarrBaseUrl: string;
  lats: Float64Array;
  lons: Float64Array;
  times: number[];
  years: number[];
  ssps: string[];
  varShapes: Record<string, number[]>;
  varChunks: Record<string, number[]>;
  varUnits: Record<string, string>;
  fetchedAt: number;
}

const CMIP6_CACHE_TTL_MS = 60 * 60 * 1000;
const CMIP6_STORE_FAILURE_TTL_MS = 10 * 60 * 1000;
const CMIP6_CHUNK_CACHE_TTL_MS = 15 * 60 * 1000;
const CMIP6_CHUNK_CACHE_MAX_ENTRIES = 256;

export interface Cmip6Metrics {
  projectionRuns: number;
  ensembleRuns: number;
  chunkFetches: number;
  chunkCacheHits: number;
  chunkCacheMisses: number;
  lastProjectionMs: number | null;
  lastEnsembleMs: number | null;
}

function createCmip6Metrics(): Cmip6Metrics {
  return {
    projectionRuns: 0,
    ensembleRuns: 0,
    chunkFetches: 0,
    chunkCacheHits: 0,
    chunkCacheMisses: 0,
    lastProjectionMs: null,
    lastEnsembleMs: null,
  };
}

let cmip6Metrics = createCmip6Metrics();

export function getCmip6Metrics(): Cmip6Metrics {
  return { ...cmip6Metrics };
}

export function resetCmip6Metrics(): void {
  cmip6Metrics = createCmip6Metrics();
}

/** Runs `fn` over `items` with at most `limit` concurrent calls. Exported for tests. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const width = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const workers = Array.from({ length: width }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function readCmip6EnsembleConcurrency(): number {
  const raw = Number(process.env.DESTINE_CMIP6_ENSEMBLE_CONCURRENCY);
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 2;
}
const storeMetaCache = new Map<string, Cmip6StoreMeta>();
// Negative cache: a locked or missing dataset is not re-probed on every request.
const storeFailureCache = new Map<string, { until: number; kind: Cmip6ErrorKind; message: string }>();
// Successful chunk reads only; a transient failure must not be cached.
const chunkResultCache = new Map<string, { expiresAt: number; result: Cmip6ChunkReadResult }>();
const extractionCache = new Map<string, { expiresAt: number; payload: Cmip6ExtractionPayload }>();
const ensembleCache = new Map<string, { expiresAt: number; payload: Cmip6EnsemblePayload }>();
let catalogCache: { expiresAt: number; payload: Cmip6CatalogPayload } | null = null;

export function clearCmip6Caches(): void {
  storeMetaCache.clear();
  storeFailureCache.clear();
  chunkResultCache.clear();
  extractionCache.clear();
  ensembleCache.clear();
  catalogCache = null;
}

function parseOriginYearAndMs(unitsStr: string | undefined): { originYear: number; originMs: number } {
  const m = String(unitsStr || '').match(/days since (\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { originYear: 2015, originMs: Date.UTC(2015, 0, 1) };
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  return { originYear: y, originMs: Date.UTC(y, mo, d) };
}

export function timeValueToYear(
  dayOffset: number,
  unitsStr: string | undefined,
  calendarStr: string | undefined
): number {
  const { originYear, originMs } = parseOriginYearAndMs(unitsStr);
  const cal = String(calendarStr || '').toLowerCase();
  if (cal === 'noleap' || cal === '365_day') {
    return originYear + Math.floor(dayOffset / 365);
  }
  if (cal === '360_day') {
    return originYear + Math.floor(dayOffset / 360);
  }
  return new Date(originMs + dayOffset * 86400000).getUTCFullYear();
}

function decodeNumericCoordBuffer(buf: Buffer, dataType: string): number[] {
  const dt = String(dataType || 'float64').toLowerCase();
  if (dt === 'int64') {
    const arr = new BigInt64Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 8));
    return Array.from(arr, Number);
  }
  if (dt === 'int32') {
    const arr = new Int32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    return Array.from(arr);
  }
  if (dt === 'float32') {
    const arr = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    return Array.from(arr);
  }
  const arr = new Float64Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 8));
  return Array.from(arr);
}

async function ensureCmip6StoreMeta(
  itemId: string,
  authHeader: string,
  fetchImpl: typeof fetch
): Promise<Cmip6StoreMeta> {
  const existing = storeMetaCache.get(itemId);
  if (existing && Date.now() - existing.fetchedAt < 6 * 60 * 60 * 1000) {
    return existing;
  }

  const cachedFailure = storeFailureCache.get(itemId);
  if (cachedFailure && Date.now() < cachedFailure.until) {
    throw new Cmip6DataError(cachedFailure.kind, 'CMIP6_STORE_UNAVAILABLE_CACHED', cachedFailure.message, {
      itemId,
    });
  }

  const zarrBaseUrl = `${DESTINE_API_DOMAIN}/cmip6/${itemId}-v0.zarr`;
  const [zarrRes, latRes, lonRes, timeRes] = await Promise.all([
    fetchWithTimeout(`${zarrBaseUrl}/zarr.json`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
    fetchWithTimeout(`${zarrBaseUrl}/lat/c/0`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
    fetchWithTimeout(`${zarrBaseUrl}/lon/c/0`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
    fetchWithTimeout(`${zarrBaseUrl}/time/c/0`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
  ]);

  if (!zarrRes.ok || !latRes.ok || !lonRes.ok || !timeRes.ok) {
    const bad = [zarrRes, latRes, lonRes, timeRes].find((r) => !r.ok);
    const status = bad?.status ?? 502;
    const kind: Cmip6ErrorKind = status === 401 || status === 403 ? 'entitlement' : 'unavailable';
    const message = `CMIP6 metadata fetch failed for ${itemId} (HTTP ${status}).`;
    storeFailureCache.set(itemId, { until: Date.now() + CMIP6_STORE_FAILURE_TTL_MS, kind, message });
    throw new Cmip6DataError(
      kind,
      kind === 'entitlement' ? 'CMIP6_ENTITLEMENT_REQUIRED' : 'CMIP6_STORE_UNAVAILABLE',
      message,
      { itemId, status }
    );
  }

  const zarrJson = (await zarrRes.json()) as {
    consolidated_metadata?: {
      metadata?: Record<
        string,
        {
          node_type?: string;
          shape?: number[];
          data_type?: string;
          chunk_grid?: { configuration?: { chunk_shape?: number[] } };
          attributes?: { units?: string; calendar?: string };
        }
      >;
    };
  };
  const metaMap = zarrJson.consolidated_metadata?.metadata ?? {};

  const latBuf = zlib.zstdDecompressSync(Buffer.from(await latRes.arrayBuffer()));
  const lonBuf = zlib.zstdDecompressSync(Buffer.from(await lonRes.arrayBuffer()));
  const timeBuf = zlib.zstdDecompressSync(Buffer.from(await timeRes.arrayBuffer()));

  const latDtype = metaMap.lat?.data_type || 'float64';
  const lonDtype = metaMap.lon?.data_type || 'float64';
  const timeDtype = metaMap.time?.data_type || 'int64';

  const lats = Float64Array.from(decodeNumericCoordBuffer(latBuf, latDtype));
  const lons = Float64Array.from(decodeNumericCoordBuffer(lonBuf, lonDtype));
  const times = decodeNumericCoordBuffer(timeBuf, timeDtype);
  const tUnits = metaMap.time?.attributes?.units;
  const tCal = metaMap.time?.attributes?.calendar;
  const years = times.map((tv) => timeValueToYear(tv, tUnits, tCal));

  let ssps: string[] = [];
  if (metaMap.experiment_id) {
    const expRes = await fetchWithTimeout(
      `${zarrBaseUrl}/experiment_id/c/0`,
      { headers: { Authorization: authHeader } },
      fetchImpl,
      12000
    );
    if (expRes.ok) {
      const expRaw = zlib.zstdDecompressSync(Buffer.from(await expRes.arrayBuffer()));
      ssps = expRaw.toString('utf8').match(/ssp\d{3}/g) ?? [];
    }
  }

  const varShapes: Record<string, number[]> = {};
  const varChunks: Record<string, number[]> = {};
  const varUnits: Record<string, string> = {};
  for (const [k, node] of Object.entries(metaMap)) {
    if (node.node_type !== 'array') continue;
    if (node.shape) varShapes[k] = node.shape;
    if (node.chunk_grid?.configuration?.chunk_shape) {
      varChunks[k] = node.chunk_grid.configuration.chunk_shape;
    }
    if (node.attributes?.units) varUnits[k] = node.attributes.units;
  }

  const result: Cmip6StoreMeta = {
    zarrBaseUrl,
    lats,
    lons,
    times,
    years,
    ssps,
    varShapes,
    varChunks,
    varUnits,
    fetchedAt: Date.now(),
  };
  storeMetaCache.set(itemId, result);
  storeFailureCache.delete(itemId);
  return result;
}

function findNearestGridCell(lats: Float64Array, lons: Float64Array, targetLat: number, targetLon: number) {
  let yi = 0;
  let bestY = Infinity;
  for (let i = 0; i < lats.length; i++) {
    const d = Math.abs(lats[i] - targetLat);
    if (d < bestY) {
      bestY = d;
      yi = i;
    }
  }
  const normalizedTargetLon = targetLon < 0 ? targetLon + 360 : targetLon;
  let xi = 0;
  let bestX = Infinity;
  for (let i = 0; i < lons.length; i++) {
    const lon360 = lons[i] < 0 ? lons[i] + 360 : lons[i];
    const d = Math.abs(lon360 - normalizedTargetLon);
    if (d < bestX) {
      bestX = d;
      xi = i;
    }
  }
  const gridLat = Number(lats[yi].toFixed(3));
  const rawLon = lons[xi];
  const gridLon = Number((rawLon > 180 ? rawLon - 360 : rawLon).toFixed(3));
  const dLat =
    yi > 0
      ? Math.abs(lats[yi] - lats[yi - 1])
      : yi + 1 < lats.length
      ? Math.abs(lats[yi + 1] - lats[yi])
      : 1.0;
  const dLon =
    xi > 0
      ? Math.abs(lons[xi] - lons[xi - 1])
      : xi + 1 < lons.length
      ? Math.abs(lons[xi + 1] - lons[xi])
      : 1.0;

  const bounds: [number, number, number, number] = [
    Number((gridLon - dLon / 2).toFixed(3)),
    Number((gridLat - dLat / 2).toFixed(3)),
    Number((gridLon + dLon / 2).toFixed(3)),
    Number((gridLat + dLat / 2).toFixed(3)),
  ];

  return { yi, xi, gridLat, gridLon, bounds };
}

/**
 * Computes annual means from a Zarr v3 CMIP6 variable for a given spatial point across selected time chunk indices.
 */
async function readCmip6AnnualByTimeChunks(params: {
  meta: Cmip6StoreMeta;
  varName: string;
  expIdx: number | null; // null for historical 3D [t,y,x], integer for ScenarioMIP 4D [exp,t,y,x]
  yi: number;
  xi: number;
  chunkIndicesT: number[];
  authHeader: string;
  fetchImpl: typeof fetch;
}): Promise<Cmip6ChunkReadResult> {
  const { meta, varName, expIdx, yi, xi, chunkIndicesT, authHeader, fetchImpl } = params;
  const requestedChunks = chunkIndicesT.length;

  const cacheKey = `${meta.zarrBaseUrl}|${varName}|${expIdx ?? 'h'}|${yi}|${xi}|${chunkIndicesT.join(',')}`;
  const memo = chunkResultCache.get(cacheKey);
  if (memo && Date.now() < memo.expiresAt) {
    cmip6Metrics.chunkCacheHits += 1;
    return memo.result;
  }
  cmip6Metrics.chunkCacheMisses += 1;

  const remember = (result: Cmip6ChunkReadResult): Cmip6ChunkReadResult => {
    if (result.failures.length === 0 && result.unitMismatch === null && result.byYear.size > 0) {
      if (chunkResultCache.size >= CMIP6_CHUNK_CACHE_MAX_ENTRIES) {
        const oldest = chunkResultCache.keys().next().value;
        if (oldest !== undefined) chunkResultCache.delete(oldest);
      }
      chunkResultCache.set(cacheKey, { expiresAt: Date.now() + CMIP6_CHUNK_CACHE_TTL_MS, result });
    }
    return result;
  };
  const emptyResult = (failure: string): Cmip6ChunkReadResult => ({
    byYear: new Map(),
    requestedChunks,
    loadedChunks: 0,
    failures: [],
    rejectedSamples: 0,
    unitMismatch: failure,
  });

  const chunkShape = meta.varChunks[varName];
  const shape = meta.varShapes[varName];
  if (!chunkShape || !shape) return emptyResult(`${varName} is absent from the store metadata`);

  const spec = CMIP6_VARIABLE_SPECS[varName];
  const declaredUnits = meta.varUnits[varName];
  if (spec && !unitsMatch(declaredUnits, spec.units)) {
    return emptyResult(
      `${varName} declares units '${declaredUnits ?? 'unknown'}', expected '${spec.units}'`
    );
  }
  const plausible = spec?.plausible;

  const hasExpAxis = expIdx !== null && shape.length === 4;
  const tChunkLen = hasExpAxis ? chunkShape[1] : chunkShape[0];
  const yChunkLen = hasExpAxis ? chunkShape[2] : chunkShape[1];
  const xChunkLen = hasExpAxis ? chunkShape[3] : chunkShape[2];
  const tTotal = hasExpAxis ? shape[1] : shape[0];

  const cY = Math.floor(yi / yChunkLen);
  const lY = yi % yChunkLen;
  const cX = Math.floor(xi / xChunkLen);
  const lX = xi % xChunkLen;

  const byYear = new Map<number, number[]>();
  const failures: Cmip6ChunkFailure[] = [];
  let loadedChunks = 0;
  let rejectedSamples = 0;

  await Promise.all(
    chunkIndicesT.map(async (cT) => {
      const startT = cT * tChunkLen;
      if (startT >= tTotal) {
        failures.push({ chunkIndex: cT, reason: 'empty' });
        return;
      }
      const endT = Math.min(tTotal - 1, startT + tChunkLen - 1);
      const url = hasExpAxis
        ? `${meta.zarrBaseUrl}/${varName}/c/${expIdx}/${cT}/${cY}/${cX}`
        : `${meta.zarrBaseUrl}/${varName}/c/${cT}/${cY}/${cX}`;
      let buf: Buffer;
      try {
        cmip6Metrics.chunkFetches += 1;
        const res = await fetchWithTimeout(url, { headers: { Authorization: authHeader } }, fetchImpl, 20000);
        if (!res.ok) {
          failures.push({ chunkIndex: cT, reason: 'http', status: res.status });
          return;
        }
        buf = Buffer.from(await res.arrayBuffer());
      } catch {
        failures.push({ chunkIndex: cT, reason: 'decode' });
        return;
      }

      try {
        if (buf.length < 16) throw new Error('truncated chunk');
        const blocksize = buf.readUInt32LE(8);
        if (blocksize === 0) throw new Error('zero block size');
        const blockCache = new Map<number, Buffer>();

        for (let tGlobal = startT; tGlobal <= endT; tGlobal++) {
          const lT = tGlobal - startT;
          const elemIdx = (lT * yChunkLen + lY) * xChunkLen + lX;
          const byteOff = elemIdx * 4;
          const bIdx = Math.floor(byteOff / blocksize);
          const inB = byteOff % blocksize;
          let block = blockCache.get(bIdx);
          if (!block) {
            block = decodeBloscZstdBlock(buf, bIdx);
            blockCache.set(bIdx, block);
          }
          if (inB + 4 > block.length) {
            rejectedSamples += 1;
            continue;
          }
          const val = block.readFloatLE(inB);
          const outOfRange =
            plausible !== undefined && (val < plausible[0] || val > plausible[1]);
          if (!Number.isFinite(val) || Math.abs(val) > 1e15 || outOfRange) {
            rejectedSamples += 1;
            continue;
          }
          const year = meta.years[tGlobal];
          if (!Number.isFinite(year)) {
            rejectedSamples += 1;
            continue;
          }
          const list = byYear.get(year) ?? [];
          list.push(val);
          byYear.set(year, list);
        }
        loadedChunks += 1;
      } catch {
        failures.push({ chunkIndex: cT, reason: 'decode' });
      }
    })
  );

  failures.sort((a, b) => a.chunkIndex - b.chunkIndex);
  return remember({ byYear, requestedChunks, loadedChunks, failures, rejectedSamples, unitMismatch: null });
}

function selectRepresentativeChunksForYears(
  years: number[],
  tChunkLen: number,
  targetYears: number[]
): number[] {
  const chunkSet = new Set<number>();
  for (const targetY of targetYears) {
    const idx = years.findIndex((y) => y >= targetY);
    if (idx >= 0) {
      chunkSet.add(Math.floor(idx / tChunkLen));
    }
  }
  return Array.from(chunkSet).sort((a, b) => a - b);
}

function meanArr(vals: number[] | undefined): number | null {
  if (!vals || vals.length === 0) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function summarizeYears(
  years: number[],
  tasByY: Map<number, number[]>,
  tasmaxByY: Map<number, number[]>,
  prByY: Map<number, number[]>,
  rsdsByY: Map<number, number[]>,
  hursByY: Map<number, number[]>,
  windByY: Map<number, number[]>
) {
  const tasVals: number[] = [];
  const tmaxVals: number[] = [];
  const prAnnVals: number[] = [];
  const rsdsVals: number[] = [];
  const hursVals: number[] = [];
  const windVals: number[] = [];

  for (const y of years) {
    const tv = meanArr(tasByY.get(y));
    if (tv !== null) tasVals.push(tv - 273.15);
    const tx = meanArr(tasmaxByY.get(y));
    if (tx !== null) tmaxVals.push(tx - 273.15);
    const pv = meanArr(prByY.get(y));
    if (pv !== null) prAnnVals.push(Math.max(0, pv * 86400 * 365.25));
    const rv = meanArr(rsdsByY.get(y));
    if (rv !== null) rsdsVals.push(rv);
    const hv = meanArr(hursByY.get(y));
    if (hv !== null) hursVals.push(hv);
    const wv = meanArr(windByY.get(y));
    if (wv !== null) windVals.push(wv);
  }

  return {
    meanTasC: tasVals.length ? Number((tasVals.reduce((a, b) => a + b, 0) / tasVals.length).toFixed(2)) : null,
    meanTasMaxC: tmaxVals.length
      ? Number((tmaxVals.reduce((a, b) => a + b, 0) / tmaxVals.length).toFixed(2))
      : null,
    annualPrMm: prAnnVals.length
      ? Number((prAnnVals.reduce((a, b) => a + b, 0) / prAnnVals.length).toFixed(1))
      : null,
    meanRsdsWm2: rsdsVals.length
      ? Number((rsdsVals.reduce((a, b) => a + b, 0) / rsdsVals.length).toFixed(1))
      : null,
    meanHursPct: hursVals.length
      ? Number((hursVals.reduce((a, b) => a + b, 0) / hursVals.length).toFixed(1))
      : null,
    meanWindMs: windVals.length
      ? Number((windVals.reduce((a, b) => a + b, 0) / windVals.length).toFixed(2))
      : null,
  };
}

export async function getCmip6Catalog(opts?: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<Cmip6CatalogPayload> {
  if (catalogCache && Date.now() < catalogCache.expiresAt) {
    return catalogCache.payload;
  }

  const models: Cmip6ModelInfo[] = CMIP6_MODEL_SPECS.map((spec) => ({
    modelId: spec.modelId,
    title: spec.title,
    historicalItemId: spec.historicalItemId,
    scenarioItemId: spec.scenarioItemId,
    gridLabel: spec.gridLabel,
    nativeResolution: spec.nativeResolution,
    ssps: spec.defaultSsps,
    variables: spec.defaultVars,
    coversBotswana: true,
  }));

  const payload: Cmip6CatalogPayload = {
    models,
    commonVariables: ['tas', 'pr'],
    commonScenarios: ['ssp245', 'ssp126', 'ssp370', 'ssp585'],
    disclaimer:
      'CMIP6 Global Climate Models run at ~78–185 km native grid spacing. They are independent climate projections, NOT DestinE Climate DT (~5 km) runs, and must NOT be spliced raw onto ERA5-Land values without bias adjustment.',
    checkedAt: new Date().toISOString(),
  };
  catalogCache = { expiresAt: Date.now() + CMIP6_CACHE_TTL_MS, payload };
  return payload;
}

/**
 * `variables` opts into optional variables beyond the core pair (tas, pr). Optional
 * variables are never fetched speculatively: each one costs extra upstream chunk reads.
 */
export async function extractCmip6Projection(params: {
  modelId?: string;
  ssp?: string;
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  variables?: string[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<Cmip6ExtractionPayload> {
  const startedAt = Date.now();
  cmip6Metrics.projectionRuns += 1;
  const apiKey = getDestineApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }
  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);

  const spec =
    CMIP6_MODEL_SPECS.find((m) => m.modelId === params.modelId) ?? CMIP6_MODEL_SPECS[0];
  const requestedSsp = (params.ssp || 'ssp245').toLowerCase();

  const [histMeta, scenMeta] = await Promise.all([
    ensureCmip6StoreMeta(spec.historicalItemId, authHeader, fetchImpl),
    ensureCmip6StoreMeta(spec.scenarioItemId, authHeader, fetchImpl),
  ]);

  const availableSsps = scenMeta.ssps.length > 0 ? scenMeta.ssps : spec.defaultSsps;
  const activeSsp = availableSsps.includes(requestedSsp)
    ? requestedSsp
    : availableSsps.includes('ssp245')
    ? 'ssp245'
    : availableSsps[0];
  const expIdx = Math.max(0, availableSsps.indexOf(activeSsp));

  const cell = findNearestGridCell(scenMeta.lats, scenMeta.lons, params.lat, params.lon);
  const variablesKey = (params.variables ?? [])
    .map((name) => name.trim())
    .filter(Boolean)
    .sort()
    .join('+');
  const cacheKey = `${spec.modelId}:${activeSsp}:${cell.gridLat},${cell.gridLon}:${variablesKey}`;
  const cached = extractionCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return {
      ...cached.payload,
      targetId: params.targetId,
      targetName: params.targetName,
      requestedLat: params.lat,
      requestedLon: params.lon,
      cached: true,
    };
  }

  const histCell = findNearestGridCell(histMeta.lats, histMeta.lons, params.lat, params.lon);
  const histTChunkLen = histMeta.varChunks.tas?.[0] ?? 720;
  const scenTChunkLen = scenMeta.varChunks.tas?.[1] ?? 720;

  // Sample WMO 1995-2014 baseline chunks + 2025-2100 scenario chunks
  const histChunks = selectRepresentativeChunksForYears(
    histMeta.years,
    histTChunkLen,
    [1995, 2002, 2008, 2013]
  );
  const scenChunks = selectRepresentativeChunksForYears(
    scenMeta.years,
    scenTChunkLen,
    [2025, 2035, 2050, 2070, 2090]
  );

  const coreVars = CMIP6_CORE_VARIABLES;
  const publishedIn = (name: string): boolean =>
    Boolean(histMeta.varShapes[name] && scenMeta.varShapes[name]);

  const requestedOptional = (params.variables ?? [])
    .map((name) => name.trim())
    .filter(
      (name) => name.length > 0 && !coreVars.includes(name) && CMIP6_VARIABLE_SPECS[name] !== undefined
    );
  const optionalAvailable = requestedOptional.filter(publishedIn);
  const candidateVars: string[] = [...coreVars.filter(publishedIn), ...optionalAvailable];
  const missingVariables = [...coreVars, ...requestedOptional].filter(
    (name) => !candidateVars.includes(name)
  );
  const windVar = candidateVars.find((name) => name === 'sfcWind' || name === 'sfcWindmax') ?? null;

  const [histResults, scenResults] = await Promise.all([
    Promise.all(
      candidateVars.map(async (v) => [
        v,
        await readCmip6AnnualByTimeChunks({
          meta: histMeta,
          varName: v,
          expIdx: null,
          yi: histCell.yi,
          xi: histCell.xi,
          chunkIndicesT: histChunks,
          authHeader,
          fetchImpl,
        }),
      ] as const)
    ),
    Promise.all(
      candidateVars.map(async (v) => [
        v,
        await readCmip6AnnualByTimeChunks({
          meta: scenMeta,
          varName: v,
          expIdx,
          yi: cell.yi,
          xi: cell.xi,
          chunkIndicesT: scenChunks,
          authHeader,
          fetchImpl,
        }),
      ] as const)
    ),
  ]);

  const histReads = new Map<string, Cmip6ChunkReadResult>(histResults);
  const scenReads = new Map<string, Cmip6ChunkReadResult>(scenResults);
  const histByVar = new Map<string, Map<number, number[]>>(
    [...histReads].map(([name, read]) => [name, read.byYear] as [string, Map<number, number[]>])
  );
  const scenByVar = new Map<string, Map<number, number[]>>(
    [...scenReads].map(([name, read]) => [name, read.byYear] as [string, Map<number, number[]>])
  );

  // Core variables must carry usable data before any aggregate is published.
  const emptyRead = (): Cmip6ChunkReadResult => ({
    byYear: new Map(),
    requestedChunks: 0,
    loadedChunks: 0,
    failures: [],
    rejectedSamples: 0,
    unitMismatch: null,
  });
  const coreReads = ['tas', 'pr'].flatMap((name) => [
    histReads.get(name) ?? emptyRead(),
    scenReads.get(name) ?? emptyRead(),
  ]);
  const missingCore = [
    (histByVar.get('tas')?.size ?? 0) === 0 ? 'tas (historical)' : null,
    (scenByVar.get('tas')?.size ?? 0) === 0 ? 'tas (scenario)' : null,
    (histByVar.get('pr')?.size ?? 0) === 0 ? 'pr (historical)' : null,
    (scenByVar.get('pr')?.size ?? 0) === 0 ? 'pr (scenario)' : null,
  ].filter((label): label is string => label !== null);
  if (missingCore.length > 0) {
    const kind = classifyFailure(coreReads);
    throw new Cmip6DataError(
      kind,
      'CMIP6_EXTRACTION_INCOMPLETE',
      `CMIP6 extraction for ${spec.modelId} ${activeSsp} is incomplete: no usable ${missingCore.join(
        ', '
      )} data.`,
      { modelId: spec.modelId, ssp: activeSsp, missing: missingCore }
    );
  }

  const histYears = Array.from(histByVar.get('tas')?.keys() ?? [])
    .filter((y) => y >= 1995 && y <= 2014)
    .sort((a, b) => a - b);
  const scenYearsAll = Array.from(scenByVar.get('tas')?.keys() ?? []).sort((a, b) => a - b);

  const emptyMap = new Map<number, number[]>();
  const histStats = summarizeYears(
    histYears,
    histByVar.get('tas') ?? emptyMap,
    histByVar.get('tasmax') ?? emptyMap,
    histByVar.get('pr') ?? emptyMap,
    histByVar.get('rsds') ?? emptyMap,
    histByVar.get('hurs') ?? emptyMap,
    windVar ? histByVar.get(windVar) ?? emptyMap : emptyMap
  );

  const historicalPeriod: Cmip6PeriodSummary = {
    label: 'Historical Baseline (1995–2014)',
    startYear: histYears[0] ?? 1995,
    endYear: histYears[histYears.length - 1] ?? 2014,
    isHistorical: true,
    ...histStats,
    tempDeltaVsHistC: 0,
    precipDeltaVsHistPct: 0,
    rsdsDeltaVsHistPct: 0,
  };

  const windows = [
    { label: 'Near-Term (2025–2040)', start: 2025, end: 2040 },
    { label: 'Mid-Century (2041–2065)', start: 2041, end: 2065 },
    { label: 'Late-Century (2080–2100)', start: 2080, end: 2100 },
  ];

  const futurePeriods: Cmip6PeriodSummary[] = windows.map((w) => {
    const yrs = scenYearsAll.filter((y) => y >= w.start && y <= w.end);
    const st = summarizeYears(
      yrs,
      scenByVar.get('tas') ?? emptyMap,
      scenByVar.get('tasmax') ?? emptyMap,
      scenByVar.get('pr') ?? emptyMap,
      scenByVar.get('rsds') ?? emptyMap,
      scenByVar.get('hurs') ?? emptyMap,
      windVar ? scenByVar.get(windVar) ?? emptyMap : emptyMap
    );
    return {
      label: w.label,
      startYear: yrs[0] ?? w.start,
      endYear: yrs[yrs.length - 1] ?? w.end,
      isHistorical: false,
      ...st,
      tempDeltaVsHistC:
        st.meanTasC !== null && histStats.meanTasC !== null
          ? Number((st.meanTasC - histStats.meanTasC).toFixed(2))
          : null,
      precipDeltaVsHistPct:
        st.annualPrMm !== null && histStats.annualPrMm !== null && histStats.annualPrMm > 0
          ? Number((((st.annualPrMm - histStats.annualPrMm) / histStats.annualPrMm) * 100).toFixed(1))
          : null,
      rsdsDeltaVsHistPct:
        st.meanRsdsWm2 !== null && histStats.meanRsdsWm2 !== null && histStats.meanRsdsWm2 > 0
          ? Number((((st.meanRsdsWm2 - histStats.meanRsdsWm2) / histStats.meanRsdsWm2) * 100).toFixed(1))
          : null,
    };
  });

  // Scenario comparison across other accessible SSPs (using tas & pr for mid & late century chunks)
  const midLateChunks = selectRepresentativeChunksForYears(scenMeta.years, scenTChunkLen, [2050, 2090]);
  const compareSsps = ['ssp126', 'ssp245', 'ssp370', 'ssp585'].filter((s) => availableSsps.includes(s));
  const scenarioComparison = await Promise.all(
    compareSsps.map(async (sspId) => {
      if (sspId === activeSsp) {
        const mid = futurePeriods[1];
        const late = futurePeriods[2];
        return {
          ssp: sspId,
          midCenturyTempDeltaC: mid?.tempDeltaVsHistC ?? null,
          midCenturyPrecipDeltaPct: mid?.precipDeltaVsHistPct ?? null,
          lateCenturyTempDeltaC: late?.tempDeltaVsHistC ?? null,
          lateCenturyPrecipDeltaPct: late?.precipDeltaVsHistPct ?? null,
        };
      }
      const sExpIdx = availableSsps.indexOf(sspId);
      const [tasM, prM] = await Promise.all([
        readCmip6AnnualByTimeChunks({
          meta: scenMeta,
          varName: 'tas',
          expIdx: sExpIdx,
          yi: cell.yi,
          xi: cell.xi,
          chunkIndicesT: midLateChunks,
          authHeader,
          fetchImpl,
        }),
        readCmip6AnnualByTimeChunks({
          meta: scenMeta,
          varName: 'pr',
          expIdx: sExpIdx,
          yi: cell.yi,
          xi: cell.xi,
          chunkIndicesT: midLateChunks,
          authHeader,
          fetchImpl,
        }),
      ]);
      const yrs = Array.from(tasM.byYear.keys()).sort((a, b) => a - b);
      const midYrs = yrs.filter((y) => y >= 2041 && y <= 2065);
      const lateYrs = yrs.filter((y) => y >= 2080 && y <= 2100);
      const midSt = summarizeYears(midYrs, tasM.byYear, emptyMap, prM.byYear, emptyMap, emptyMap, emptyMap);
      const lateSt = summarizeYears(lateYrs, tasM.byYear, emptyMap, prM.byYear, emptyMap, emptyMap, emptyMap);
      return {
        ssp: sspId,
        midCenturyTempDeltaC:
          midSt.meanTasC !== null && histStats.meanTasC !== null
            ? Number((midSt.meanTasC - histStats.meanTasC).toFixed(2))
            : null,
        midCenturyPrecipDeltaPct:
          midSt.annualPrMm !== null && histStats.annualPrMm !== null && histStats.annualPrMm > 0
            ? Number((((midSt.annualPrMm - histStats.annualPrMm) / histStats.annualPrMm) * 100).toFixed(1))
            : null,
        lateCenturyTempDeltaC:
          lateSt.meanTasC !== null && histStats.meanTasC !== null
            ? Number((lateSt.meanTasC - histStats.meanTasC).toFixed(2))
            : null,
        lateCenturyPrecipDeltaPct:
          lateSt.annualPrMm !== null && histStats.annualPrMm !== null && histStats.annualPrMm > 0
            ? Number((((lateSt.annualPrMm - histStats.annualPrMm) / histStats.annualPrMm) * 100).toFixed(1))
            : null,
      };
    })
  );

  // Build ordered annual series from sampled historical + future years
  const annualSeries: Cmip6AnnualPoint[] = [];
  for (const y of histYears) {
    const tv = meanArr(histByVar.get('tas')?.get(y));
    const pv = meanArr(histByVar.get('pr')?.get(y));
    const rv = meanArr(histByVar.get('rsds')?.get(y));
    const tasC = tv !== null ? Number((tv - 273.15).toFixed(2)) : null;
    const prMm = pv !== null ? Number(Math.max(0, pv * 86400 * 365.25).toFixed(1)) : null;
    annualSeries.push({
      year: y,
      periodType: 'historical',
      tasC,
      prMm,
      rsdsWm2: rv !== null ? Number(rv.toFixed(1)) : null,
      tempAnomalyVsHistC:
        tasC !== null && histStats.meanTasC !== null
          ? Number((tasC - histStats.meanTasC).toFixed(2))
          : null,
      precipAnomalyVsHistPct:
        prMm !== null && histStats.annualPrMm !== null && histStats.annualPrMm > 0
          ? Number((((prMm - histStats.annualPrMm) / histStats.annualPrMm) * 100).toFixed(1))
          : null,
    });
  }
  for (const y of scenYearsAll) {
    const tv = meanArr(scenByVar.get('tas')?.get(y));
    const pv = meanArr(scenByVar.get('pr')?.get(y));
    const rv = meanArr(scenByVar.get('rsds')?.get(y));
    const tasC = tv !== null ? Number((tv - 273.15).toFixed(2)) : null;
    const prMm = pv !== null ? Number(Math.max(0, pv * 86400 * 365.25).toFixed(1)) : null;
    annualSeries.push({
      year: y,
      periodType: 'projection',
      tasC,
      prMm,
      rsdsWm2: rv !== null ? Number(rv.toFixed(1)) : null,
      tempAnomalyVsHistC:
        tasC !== null && histStats.meanTasC !== null
          ? Number((tasC - histStats.meanTasC).toFixed(2))
          : null,
      precipAnomalyVsHistPct:
        prMm !== null && histStats.annualPrMm !== null && histStats.annualPrMm > 0
          ? Number((((prMm - histStats.annualPrMm) / histStats.annualPrMm) * 100).toFixed(1))
          : null,
    });
  }

  const qualityVariables = candidateVars.map((name) => {
    const hist = histReads.get(name) ?? emptyRead();
    const scen = scenReads.get(name) ?? emptyRead();
    const merged: Cmip6ChunkReadResult = {
      byYear: new Map([...hist.byYear, ...scen.byYear]),
      requestedChunks: hist.requestedChunks + scen.requestedChunks,
      loadedChunks: hist.loadedChunks + scen.loadedChunks,
      failures: [...hist.failures, ...scen.failures],
      rejectedSamples: hist.rejectedSamples + scen.rejectedSamples,
      unitMismatch: hist.unitMismatch ?? scen.unitMismatch,
    };
    return variableQuality(name, merged, CMIP6_VARIABLE_SPECS[name]?.units ?? '');
  });

  const issues: string[] = [];
  for (const quality of qualityVariables) {
    if (!quality.complete) {
      issues.push(
        `${quality.variable}: ${quality.failureReasons.join('; ') || 'incomplete coverage'} (${
          quality.yearsRetrieved
        } year(s) retrieved)`
      );
    }
  }
  // Variables a dataset simply does not publish are reported through `missingVariables`,
  // not as extraction-quality issues.
  const dataQuality: Cmip6DataQuality = {
    status: issues.length === 0 ? 'complete' : 'partial',
    coreVariables: CMIP6_CORE_VARIABLES,
    coreVariablesComplete: CMIP6_CORE_VARIABLES.every((name) => {
      const quality = qualityVariables.find((q) => q.variable === name);
      return quality !== undefined && quality.yearsRetrieved > 0;
    }),
    variables: qualityVariables,
    issues,
  };

  const payload: Cmip6ExtractionPayload = {
    modelId: spec.modelId,
    ssp: activeSsp,
    availableSsps,
    targetId: params.targetId,
    targetName: params.targetName,
    requestedLat: params.lat,
    requestedLon: params.lon,
    gridLat: cell.gridLat,
    gridLon: cell.gridLon,
    nativeGridCellBounds: cell.bounds,
    nativeResolution: spec.nativeResolution,
    variablesExtracted: candidateVars,
    missingVariables,
    historicalPeriod,
    futurePeriods,
    scenarioComparison,
    annualSeries,
    provenance: {
      source: `DestinE Earth Data Hub CMIP6 (${spec.modelId})`,
      historicalDataset: `${spec.historicalItemId}-v0.zarr`,
      scenarioDataset: `${spec.scenarioItemId}-v0.zarr`,
      license: 'CC-BY-4.0 (WCRP CMIP6)',
      externalPublicationAllowed: true,
      notClimateDtNotice:
        'CMIP6 GCM projection — distinct from restricted DestinE Climate Adaptation Digital Twin (~5 km).',
      biasAdjustmentNotice:
        'Model anomalies (ΔT °C, ΔP %) are computed strictly relative to this same GCM historical baseline (1995–2014). Never splice raw GCM values directly onto ERA5-Land without quantile/delta bias adjustment.',
      uncertaintyNotice:
        'Single-GCM coarse grid representation (~78–185 km). Evaluate multi-model spread before infrastructure design.',
    },
    dataQuality,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  // Partial results are reported honestly but never cached, so a retry can recover them.
  if (dataQuality.status === 'complete') {
    extractionCache.set(cacheKey, { expiresAt: Date.now() + CMIP6_CACHE_TTL_MS, payload });
  }
  recordDestineRequestSuccess(spec.scenarioItemId);
  cmip6Metrics.lastProjectionMs = Date.now() - startedAt;
  return payload;
}

export async function extractCmip6Ensemble(params: {
  ssp?: string;
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<Cmip6EnsemblePayload> {
  const startedAt = Date.now();
  cmip6Metrics.ensembleRuns += 1;
  const apiKey = getDestineApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }
  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);
  const ssp = (params.ssp || 'ssp245').toLowerCase();

  const cacheKey = `${ssp}:${params.lat.toFixed(1)},${params.lon.toFixed(1)}`;
  const cached = ensembleCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return {
      ...cached.payload,
      targetId: params.targetId,
      targetName: params.targetName,
      cached: true,
    };
  }

  const eligible = CMIP6_MODEL_SPECS.filter((m) => m.defaultSsps.includes(ssp));
  type MemberOutcome =
    | { ok: true; member: Cmip6EnsembleModelMember }
    | { ok: false; rejection: Cmip6EnsembleRejection };
  const membersRaw = await mapWithConcurrency(
    eligible,
    readCmip6EnsembleConcurrency(),
    async (spec): Promise<MemberOutcome | null> => {
      try {
        const [histMeta, scenMeta] = await Promise.all([
          ensureCmip6StoreMeta(spec.historicalItemId, authHeader, fetchImpl),
          ensureCmip6StoreMeta(spec.scenarioItemId, authHeader, fetchImpl),
        ]);
        const ssps = scenMeta.ssps.length > 0 ? scenMeta.ssps : spec.defaultSsps;
        const expIdx = ssps.indexOf(ssp);
        if (expIdx < 0) return null;

        const hCell = findNearestGridCell(histMeta.lats, histMeta.lons, params.lat, params.lon);
        const sCell = findNearestGridCell(scenMeta.lats, scenMeta.lons, params.lat, params.lon);

        const hChunks = selectRepresentativeChunksForYears(
          histMeta.years,
          histMeta.varChunks.tas?.[0] ?? 720,
          [2000, 2010]
        );
        const sChunks = selectRepresentativeChunksForYears(
          scenMeta.years,
          scenMeta.varChunks.tas?.[1] ?? 720,
          [2050, 2090]
        );

        const [hTas, hPr, sTas, sPr] = await Promise.all([
          readCmip6AnnualByTimeChunks({
            meta: histMeta,
            varName: 'tas',
            expIdx: null,
            yi: hCell.yi,
            xi: hCell.xi,
            chunkIndicesT: hChunks,
            authHeader,
            fetchImpl,
          }),
          readCmip6AnnualByTimeChunks({
            meta: histMeta,
            varName: 'pr',
            expIdx: null,
            yi: hCell.yi,
            xi: hCell.xi,
            chunkIndicesT: hChunks,
            authHeader,
            fetchImpl,
          }),
          readCmip6AnnualByTimeChunks({
            meta: scenMeta,
            varName: 'tas',
            expIdx,
            yi: sCell.yi,
            xi: sCell.xi,
            chunkIndicesT: sChunks,
            authHeader,
            fetchImpl,
          }),
          readCmip6AnnualByTimeChunks({
            meta: scenMeta,
            varName: 'pr',
            expIdx,
            yi: sCell.yi,
            xi: sCell.xi,
            chunkIndicesT: sChunks,
            authHeader,
            fetchImpl,
          }),
        ]);

        const empty = new Map<number, number[]>();
        const hYrs = Array.from(hTas.byYear.keys()).filter((y) => y >= 1995 && y <= 2014);
        const sYrs = Array.from(sTas.byYear.keys());
        const midYrs = sYrs.filter((y) => y >= 2041 && y <= 2065);
        const lateYrs = sYrs.filter((y) => y >= 2080 && y <= 2100);

        const hSt = summarizeYears(hYrs, hTas.byYear, empty, hPr.byYear, empty, empty, empty);
        const midSt = summarizeYears(midYrs, sTas.byYear, empty, sPr.byYear, empty, empty, empty);
        const lateSt = summarizeYears(lateYrs, sTas.byYear, empty, sPr.byYear, empty, empty, empty);

        if (hSt.meanTasC === null || hSt.annualPrMm === null) {
          return {
            ok: false,
            rejection: {
              modelId: spec.modelId,
              kind: classifyFailure([hTas, hPr]),
              reason: 'historical baseline tas/pr produced no usable annual values',
            },
          };
        }

        const member: Cmip6EnsembleModelMember = {
          modelId: spec.modelId,
          nativeResolution: spec.nativeResolution,
          gridCellBounds: sCell.bounds,
          historicalMeanTasC: hSt.meanTasC,
          historicalAnnualPrMm: hSt.annualPrMm,
          midCenturyTempDeltaC:
            midSt.meanTasC !== null ? Number((midSt.meanTasC - hSt.meanTasC).toFixed(2)) : null,
          midCenturyPrecipDeltaPct:
            midSt.annualPrMm !== null && hSt.annualPrMm > 0
              ? Number((((midSt.annualPrMm - hSt.annualPrMm) / hSt.annualPrMm) * 100).toFixed(1))
              : null,
          lateCenturyTempDeltaC:
            lateSt.meanTasC !== null ? Number((lateSt.meanTasC - hSt.meanTasC).toFixed(2)) : null,
          lateCenturyPrecipDeltaPct:
            lateSt.annualPrMm !== null && hSt.annualPrMm > 0
              ? Number((((lateSt.annualPrMm - hSt.annualPrMm) / hSt.annualPrMm) * 100).toFixed(1))
              : null,
        };
        return { ok: true, member };
      } catch (error) {
        if (error instanceof Cmip6DataError) {
          return { ok: false, rejection: { modelId: spec.modelId, kind: error.kind, reason: error.message } };
        }
        return {
          ok: false,
          rejection: {
            modelId: spec.modelId,
            kind: 'unavailable',
            reason: error instanceof Error ? error.message : 'unknown extraction failure',
          },
        };
      }
    }
  );

  const outcomes = membersRaw.filter((outcome): outcome is MemberOutcome => outcome !== null);
  const members = outcomes.flatMap((outcome) => (outcome.ok ? [outcome.member] : []));
  const rejectedMembers = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome.rejection]));

  if (members.length === 0) {
    const kind: Cmip6ErrorKind =
      rejectedMembers.length > 0 && rejectedMembers.every((r) => r.kind === 'entitlement')
        ? 'entitlement'
        : 'unavailable';
    throw new Cmip6DataError(
      kind,
      'CMIP6_ENSEMBLE_EMPTY',
      `No CMIP6 ensemble member produced usable tas/pr data for ${ssp}.`,
      { ssp, rejectedMembers }
    );
  }
  const midT = members.map((m) => m.midCenturyTempDeltaC).filter((v): v is number => v !== null);
  const midP = members.map((m) => m.midCenturyPrecipDeltaPct).filter((v): v is number => v !== null);
  const lateT = members.map((m) => m.lateCenturyTempDeltaC).filter((v): v is number => v !== null);
  const lateP = members.map((m) => m.lateCenturyPrecipDeltaPct).filter((v): v is number => v !== null);

  const rangeOf = (arr: number[], dec: number): [number, number] | null =>
    arr.length ? [Number(Math.min(...arr).toFixed(dec)), Number(Math.max(...arr).toFixed(dec))] : null;
  const meanOf = (arr: number[], dec: number): number | null =>
    arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(dec)) : null;

  const payload: Cmip6EnsemblePayload = {
    ssp,
    targetId: params.targetId,
    targetName: params.targetName,
    lat: params.lat,
    lon: params.lon,
    commonVariables: ['tas', 'pr'],
    modelsEvaluated: members.length,
    members,
    rejectedMembers,
    ensembleSummary: {
      midCenturyTempDeltaMeanC: meanOf(midT, 2),
      midCenturyTempDeltaRangeC: rangeOf(midT, 2),
      midCenturyPrecipDeltaMeanPct: meanOf(midP, 1),
      midCenturyPrecipDeltaRangePct: rangeOf(midP, 1),
      lateCenturyTempDeltaMeanC: meanOf(lateT, 2),
      lateCenturyTempDeltaRangeC: rangeOf(lateT, 2),
      lateCenturyPrecipDeltaMeanPct: meanOf(lateP, 1),
      lateCenturyPrecipDeltaRangePct: rangeOf(lateP, 1),
    },
    dataQuality: {
      status:
        rejectedMembers.length === 0
          ? 'complete'
          : members.length >= 2
          ? 'partial'
          : 'insufficient',
      validMembers: members.length,
      rejectedMembers: rejectedMembers.length,
      issues: rejectedMembers.map((r) => `${r.modelId}: ${r.kind} — ${r.reason}`),
    },
    disclaimer:
      'Multi-model CMIP6 ensemble range reflects structural GCM uncertainty across accessible models at coarse native grids (~78–185 km).',
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  if (payload.dataQuality.status === 'complete') {
    ensembleCache.set(cacheKey, { expiresAt: Date.now() + CMIP6_CACHE_TTL_MS, payload });
  }
  cmip6Metrics.lastEnsembleMs = Date.now() - startedAt;
  return payload;
}
