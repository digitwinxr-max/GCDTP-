import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  DestineEdhCollectionEntitlement,
  DestineEdhStatusPayload,
  DestineEntitlementState,
  DestineEra5ClimatePayload,
  DestineEra5GridPayload,
  DestineEra5MonthPoint,
  DestineEra5MultiVarPayload,
  DestineGridCellRecord,
  DestineRequestMetrics,
  Era5MultiVarMonthPoint,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';
import {
  DestineRequestError,
  destineRequestManager,
  parseRetryAfterHeader,
} from './destineRequestManager.ts';

export const DESTINE_STAC_URL = 'https://earthdatahub.destine.eu/api/stac/v1';
export const DESTINE_API_DOMAIN = 'https://api.earthdatahub.destine.eu';
export const DESTINE_ERA5_MONTHLY_URL = `${DESTINE_API_DOMAIN}/era5/era5-land-monthly-v0.zarr`;

const REQUEST_TIMEOUT_MS = 14000;
const STATUS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLIMATE_CACHE_TTL_MS = 30 * 60 * 1000;
const GRID_CACHE_TTL_MS = 60 * 60 * 1000;

interface DestineProbeTarget {
  collectionId: string;
  title: string;
  sampleItemId: string;
  sampleHref: string;
  probeSuffix: string;
  note: string;
}

const DEFAULT_PROBE_TARGETS: DestineProbeTarget[] = [
  {
    collectionId: 'era5',
    title: 'ERA5 & ERA5-Land Zarr Mirror',
    sampleItemId: 'era5-land-monthly',
    sampleHref: `${DESTINE_API_DOMAIN}/era5/era5-land-monthly-v0.zarr`,
    probeSuffix: '/zarr.json',
    note: 'Hourly, daily & monthly land/atmosphere reanalysis (1950–present, ~0.1°)',
  },
  {
    collectionId: 'cmip6',
    title: 'CMIP6 ScenarioMIP & Historical',
    sampleItemId: 'EC-Earth3-CC-ScenarioMIP-r1i1p1f1-day-gr',
    sampleHref: `${DESTINE_API_DOMAIN}/cmip6/EC-Earth3-CC-ScenarioMIP-r1i1p1f1-day-gr-v0.zarr`,
    probeSuffix: '/zarr.json',
    note: 'Daily climate projections (SSP2-4.5 / SSP5-8.5 through 2100 across 6 GCMs)',
  },
  {
    collectionId: 'copernicus-dem',
    title: 'Copernicus DEM (GLO-30 / GLO-90)',
    sampleItemId: 'GLO-30',
    sampleHref: `${DESTINE_API_DOMAIN}/copernicus-dem/GLO-30-v1.zarr`,
    probeSuffix: '/zarr.json',
    note: 'Global 30 m & 90 m digital elevation Zarr arrays',
  },
  {
    collectionId: 'copernicus-dem-utm',
    title: 'Copernicus DEM UTM Zones',
    sampleItemId: 'GLO-30-UTM-35S',
    sampleHref: `${DESTINE_API_DOMAIN}/copernicus-dem-utm/GLO-30-UTM-v0/35S`,
    probeSuffix: '/.zmetadata',
    note: 'Metric UTM projection tiles (zones 34S & 35S cover Botswana)',
  },
  {
    collectionId: 'sentinel-1-ard',
    title: 'Sentinel-1 ARD Radar (Sample)',
    sampleItemId: 'IW-UTM-RO-italy-33N-22',
    sampleHref: `${DESTINE_API_DOMAIN}/sentinel-1-ard/IW-UTM-RO-italy-v0/Z33N/O22`,
    probeSuffix: '/.zmetadata',
    note: 'Radiometrically terrain-corrected SAR backscatter Zarr cube sample',
  },
  {
    collectionId: 'climate-dt-2',
    title: 'Climate Change Adaptation DT (Gen 2)',
    sampleItemId: 'IFS-NEMO-SSP3-7.0-sfc-hourly-standard',
    sampleHref: `${DESTINE_API_DOMAIN}/climate-dt-2/IFS-NEMO-SSP3-7.0-sfc-hourly-standard-v0.zarr`,
    probeSuffix: '/zarr.json',
    note: 'Restricted ~5 km DestinE Digital Twin runs (requires DestinE Upgraded Access)',
  },
];

let cachedStatus: { expiresAt: number; payload: DestineEdhStatusPayload } | null = null;

export function getCachedDestineStatus(): DestineEdhStatusPayload | null {
  return cachedStatus?.payload ?? null;
}

interface Era5CoordCache {
  fetchedAt: number;
  lats: Float64Array;
  lons: Float64Array;
  daysSince1950: BigInt64Array;
  tChunkLen: number;
  yChunkLen: number;
  xChunkLen: number;
}

let cachedEra5Coords: Era5CoordCache | null = null;
const cachedClimateByGridKey = new Map<
  string,
  { expiresAt: number; payload: DestineEra5ClimatePayload }
>();
const cachedMultiVarByGridKey = new Map<
  string,
  { expiresAt: number; payload: DestineEra5MultiVarPayload }
>();
let cachedGrid: { expiresAt: number; payload: DestineEra5GridPayload } | null = null;

const requestMetricsState: DestineRequestMetrics = {
  totalRequests: 0,
  failedRequests: 0,
  rateLimited429: 0,
  lastError: null,
  lastSuccessByDataset: {},
};

export function recordDestineRequestSuccess(datasetId: string): void {
  requestMetricsState.lastSuccessByDataset[datasetId] = new Date().toISOString();
}

export function getDestineRequestMetrics(): DestineRequestMetrics {
  return {
    totalRequests: requestMetricsState.totalRequests,
    failedRequests: requestMetricsState.failedRequests,
    rateLimited429: requestMetricsState.rateLimited429,
    lastError: requestMetricsState.lastError,
    lastSuccessByDataset: { ...requestMetricsState.lastSuccessByDataset },
  };
}

export function clearDestineCaches(): void {
  cachedStatus = null;
  cachedEra5Coords = null;
  cachedClimateByGridKey.clear();
  cachedMultiVarByGridKey.clear();
  cachedGrid = null;
}

export function getDestineApiKey(explicitKey?: string): string {
  return (explicitKey ?? process.env.DESTINE_EDH_API_KEY ?? '').trim();
}

export function buildDestineAuthHeader(apiKey: string): string {
  return `Basic ${Buffer.from(`edh:${apiKey}`, 'utf8').toString('base64')}`;
}

export function sanitizeDestineError(err: unknown, extraKey?: string): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'DestinE request failed');
  const candidates = [process.env.DESTINE_EDH_API_KEY?.trim(), extraKey?.trim()].filter(
    (v): v is string => Boolean(v && v.length >= 8)
  );
  for (const key of candidates) {
    msg = msg.split(key).join('[REDACTED]');
    msg = msg.split(encodeURIComponent(key)).join('[REDACTED]');
    msg = msg.split(Buffer.from(`edh:${key}`, 'utf8').toString('base64')).join('[REDACTED]');
  }
  msg = msg.replace(/edh_key_[A-Za-z0-9_-]+/g, '[REDACTED]');
  msg = msg.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]');
  return msg.slice(0, 400);
}

/**
 * Decodes a single block from a Zarr v3 Blosc1 chunk compressed with Zstd + optional byte-shuffle.
 * Supports MEMCPYED, split streams, uncompressed fallback streams, and byte-shuffle.
 */
export function decodeBloscZstdBlock(chunkBuf: Buffer, blockIdx: number): Buffer {
  if (chunkBuf.length < 16) {
    throw new Error('Invalid Blosc chunk: smaller than 16-byte header.');
  }
  const flags = chunkBuf[2];
  const typesize = chunkBuf[3];
  const nbytes = chunkBuf.readUInt32LE(4);
  const blocksize = chunkBuf.readUInt32LE(8);
  if (nbytes === 0 || blocksize === 0) {
    throw new Error('Invalid Blosc header: zero nbytes or blocksize.');
  }
  const nblocks = Math.ceil(nbytes / blocksize);
  if (blockIdx < 0 || blockIdx >= nblocks) {
    throw new Error(`Blosc blockIdx ${blockIdx} out of range [0, ${nblocks - 1}].`);
  }

  const doshuffle = (flags & 0x01) !== 0;
  const memcpyed = (flags & 0x02) !== 0;
  const dobitshuffle = (flags & 0x04) !== 0;

  if (dobitshuffle) {
    throw new Error('Blosc bitshuffle codec is not supported by pure-Node Zarr decoder.');
  }

  const blockLen = blockIdx === nblocks - 1 ? nbytes - blockIdx * blocksize : blocksize;
  if (memcpyed) {
    return chunkBuf.subarray(16 + blockIdx * blocksize, 16 + blockIdx * blocksize + blockLen);
  }

  let pos = chunkBuf.readInt32LE(16 + blockIdx * 4);
  const blockEnd =
    blockIdx === nblocks - 1
      ? chunkBuf.length
      : chunkBuf.readInt32LE(16 + (blockIdx + 1) * 4);
  if (pos < 16 || pos >= chunkBuf.length || blockEnd > chunkBuf.length || blockEnd <= pos) {
    throw new Error(`Invalid Blosc block span [${pos}, ${blockEnd}).`);
  }

  const shuffled = Buffer.allocUnsafe(blockLen);
  let outPos = 0;

  while (outPos < blockLen && pos + 4 <= blockEnd) {
    const csize = chunkBuf.readInt32LE(pos);
    pos += 4;
    if (csize < 0) {
      throw new Error(`Unsupported negative Blosc stream size (${csize}).`);
    }
    const slice = chunkBuf.subarray(pos, pos + csize);
    const isZstdFrame =
      slice.length >= 4 &&
      slice[0] === 0x28 &&
      slice[1] === 0xb5 &&
      slice[2] === 0x2f &&
      slice[3] === 0xfd;
    const decoded = isZstdFrame ? zlib.zstdDecompressSync(slice) : slice;
    decoded.copy(shuffled, outPos);
    outPos += decoded.length;
    pos += csize;
  }

  if (!doshuffle || typesize <= 1) {
    return shuffled;
  }

  const nelem = Math.floor(blockLen / typesize);
  const unshuffled = Buffer.allocUnsafe(blockLen);
  for (let b = 0; b < typesize; b++) {
    const srcOff = b * nelem;
    for (let i = 0; i < nelem; i++) {
      unshuffled[i * typesize + b] = shuffled[srcOff + i];
    }
  }
  return unshuffled;
}

export function classifyDestineHttpStatus(httpStatus: number | null): DestineEntitlementState {
  if (httpStatus === 200) return 'unlocked';
  if (httpStatus === 403) return 'locked-upgraded-access';
  if (httpStatus === 401 || httpStatus === 426) return 'auth-failed';
  return 'unavailable';
}

/**
 * Single entry point for every Earth Data Hub upstream call. Concurrency limiting,
 * single-flight deduplication, bounded retries, Retry-After handling and operation
 * deadlines all live in the shared request manager.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  requestMetricsState.totalRequests += 1;
  let res: Response;
  try {
    res = await destineRequestManager.request(url, init, fetchImpl, timeoutMs, {
      onAttempt: (info) => {
        if (info.status === 429) requestMetricsState.rateLimited429 += 1;
      },
    });
  } catch (err) {
    // Counted here only for requests that never produced a response, so a failed
    // upstream request is counted exactly once on either path.
    requestMetricsState.failedRequests += 1;
    requestMetricsState.lastError = sanitizeDestineError(err);
    throw err;
  }

  if (res.status >= 400 && res.status !== 403) {
    requestMetricsState.failedRequests += 1;
    requestMetricsState.lastError = `HTTP ${res.status} from ${new URL(url).hostname}`;
    if (res.status === 429) {
      // A rate limit is not a generic upstream failure: callers answer the browser with
      // 429 and the same Retry-After the Earth Data Hub asked for. The delay is parsed
      // the same way the manager parses it, so delta-seconds and HTTP-dates both work.
      const host = new URL(url).hostname;
      const retryAfterMs = parseRetryAfterHeader(res.headers.get('retry-after'), Date.now());
      throw new DestineRequestError('rate-limit', `DestinE upstream rate limit (HTTP 429) at ${host}.`, {
        status: 429,
        host,
        retryAfterSec: retryAfterMs === null ? null : Math.max(1, Math.ceil(retryAfterMs / 1000)),
      });
    }
  }
  return res;
}

export async function checkDestineStatus(opts?: {
  forceRefresh?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineEdhStatusPayload> {
  const forceRefresh = Boolean(opts?.forceRefresh);
  if (!forceRefresh && cachedStatus && Date.now() < cachedStatus.expiresAt) {
    return cachedStatus.payload;
  }

  const apiKey = getDestineApiKey(opts?.apiKey);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const checkedAt = new Date().toISOString();

  // Fetch STAC collection metadata (public) to capture exact item counts
  const stacCounts = new Map<string, { title: string; count: number }>();
  try {
    const stacRes = await fetchWithTimeout(
      `${DESTINE_STAC_URL}/collections?limit=50`,
      { headers: { Accept: 'application/json' } },
      fetchImpl,
      9000
    );
    if (stacRes.ok) {
      const stacJson = (await stacRes.json()) as {
        collections?: Array<{ id?: string; title?: string; ['summaries']?: Record<string, unknown> }>;
      };
      for (const col of stacJson.collections ?? []) {
        if (col.id) {
          stacCounts.set(col.id, { title: col.title || col.id, count: 0 });
        }
      }
    }
  } catch {
    // Non-fatal: continue with curated STAC target list
  }

  if (!apiKey) {
    const unconfiguredCols: DestineEdhCollectionEntitlement[] = DEFAULT_PROBE_TARGETS.map((t) => ({
      collectionId: t.collectionId,
      title: stacCounts.get(t.collectionId)?.title ?? t.title,
      itemCount: stacCounts.get(t.collectionId)?.count ?? 0,
      sampleItemId: t.sampleItemId,
      sampleHref: t.sampleHref,
      httpStatus: null,
      entitlement: 'unconfigured',
      latencyMs: 0,
      note: t.note,
    }));
    const payload: DestineEdhStatusPayload = {
      configured: false,
      status: 'unconfigured',
      valid: false,
      apiDomain: DESTINE_API_DOMAIN,
      stacCatalogUrl: DESTINE_STAC_URL,
      unlockedCollections: 0,
      totalCollections: unconfiguredCols.length,
      climateDtUpgradeRequired: true,
      collections: unconfiguredCols,
      error: 'DESTINE_EDH_API_KEY is not configured on the server.',
      checkedAt,
    };
    cachedStatus = { expiresAt: Date.now() + STATUS_CACHE_TTL_MS, payload };
    return payload;
  }

  const authHeader = buildDestineAuthHeader(apiKey);
  const collections = await Promise.all(
    DEFAULT_PROBE_TARGETS.map(async (target): Promise<DestineEdhCollectionEntitlement> => {
      const t0 = Date.now();
      let httpStatus: number | null = null;
      try {
        const res = await fetchWithTimeout(
          `${target.sampleHref.replace(/\/$/, '')}${target.probeSuffix}`,
          { headers: { Authorization: authHeader, Accept: 'application/json' } },
          fetchImpl,
          10000
        );
        httpStatus = res.status;
      } catch {
        httpStatus = null;
      }
      return {
        collectionId: target.collectionId,
        title: stacCounts.get(target.collectionId)?.title ?? target.title,
        itemCount: stacCounts.get(target.collectionId)?.count ?? 0,
        sampleItemId: target.sampleItemId,
        sampleHref: target.sampleHref,
        httpStatus,
        entitlement: classifyDestineHttpStatus(httpStatus),
        latencyMs: Date.now() - t0,
        note: target.note,
      };
    })
  );

  const unlockedCount = collections.filter((c) => c.entitlement === 'unlocked').length;
  const hasAuthFailure = collections.some((c) => c.entitlement === 'auth-failed') && unlockedCount === 0;
  const climateDt = collections.find((c) => c.collectionId === 'climate-dt-2');
  const climateDtUpgradeRequired = climateDt?.entitlement !== 'unlocked';

  const status: DestineEdhStatusPayload['status'] =
    unlockedCount > 0 ? 'connected' : hasAuthFailure ? 'auth-failed' : 'unavailable';

  const payload: DestineEdhStatusPayload = {
    configured: true,
    status,
    valid: unlockedCount > 0,
    apiDomain: DESTINE_API_DOMAIN,
    stacCatalogUrl: DESTINE_STAC_URL,
    unlockedCollections: unlockedCount,
    totalCollections: collections.length,
    climateDtUpgradeRequired,
    collections,
    error:
      status === 'auth-failed'
        ? 'DestinE Earth Data Hub rejected DESTINE_EDH_API_KEY (HTTP 401/426).'
        : status === 'unavailable'
        ? 'DestinE Earth Data Hub API unreachable.'
        : null,
    checkedAt,
  };

  cachedStatus = { expiresAt: Date.now() + STATUS_CACHE_TTL_MS, payload };

  try {
    const db = getDbAdapter();
    const avgLatency =
      collections.length > 0
        ? Math.round(collections.reduce((acc, c) => acc + c.latencyMs, 0) / collections.length)
        : 0;
    await db.updateDataSourceState('destine-edh', {
      status: status === 'connected' ? 'live' : 'error',
      lastSyncAt: checkedAt,
      lastError: payload.error,
      recordCount: unlockedCount,
      latencyMs: avgLatency,
    });
  } catch {
    // Non-fatal if DB not yet initialized
  }

  return payload;
}

async function ensureEra5Coords(
  authHeader: string,
  fetchImpl: typeof fetch
): Promise<Era5CoordCache> {
  if (cachedEra5Coords && Date.now() - cachedEra5Coords.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedEra5Coords;
  }

  const [zarrRes, latRes, lonRes, timeRes] = await Promise.all([
    fetchWithTimeout(`${DESTINE_ERA5_MONTHLY_URL}/zarr.json`, { headers: { Authorization: authHeader } }, fetchImpl),
    fetchWithTimeout(`${DESTINE_ERA5_MONTHLY_URL}/latitude/c/0`, { headers: { Authorization: authHeader } }, fetchImpl),
    fetchWithTimeout(`${DESTINE_ERA5_MONTHLY_URL}/longitude/c/0`, { headers: { Authorization: authHeader } }, fetchImpl),
    fetchWithTimeout(`${DESTINE_ERA5_MONTHLY_URL}/valid_time/c/0`, { headers: { Authorization: authHeader } }, fetchImpl),
  ]);

  if (!zarrRes.ok || !latRes.ok || !lonRes.ok || !timeRes.ok) {
    const bad = [zarrRes, latRes, lonRes, timeRes].find((r) => !r.ok);
    throw new Error(`DestinE ERA5-Land coordinate fetch returned HTTP ${bad?.status ?? 502}.`);
  }

  const zarrMeta = (await zarrRes.json()) as {
    consolidated_metadata?: {
      metadata?: Record<string, { chunk_grid?: { configuration?: { chunk_shape?: number[] } } }>;
    };
  };
  const t2mChunkShape =
    zarrMeta.consolidated_metadata?.metadata?.t2m?.chunk_grid?.configuration?.chunk_shape ?? [
      120, 200, 200,
    ];

  const latBuf = zlib.zstdDecompressSync(Buffer.from(await latRes.arrayBuffer()));
  const lonBuf = zlib.zstdDecompressSync(Buffer.from(await lonRes.arrayBuffer()));
  const timeBuf = zlib.zstdDecompressSync(Buffer.from(await timeRes.arrayBuffer()));

  cachedEra5Coords = {
    fetchedAt: Date.now(),
    lats: new Float64Array(latBuf.buffer, latBuf.byteOffset, latBuf.byteLength / 8),
    lons: new Float64Array(lonBuf.buffer, lonBuf.byteOffset, lonBuf.byteLength / 8),
    daysSince1950: new BigInt64Array(timeBuf.buffer, timeBuf.byteOffset, timeBuf.byteLength / 8),
    tChunkLen: t2mChunkShape[0] || 120,
    yChunkLen: t2mChunkShape[1] || 200,
    xChunkLen: t2mChunkShape[2] || 200,
  };
  return cachedEra5Coords;
}

function daysSince1950ToYm(days: bigint): string {
  const epoch1950 = Date.UTC(1950, 0, 1);
  return new Date(epoch1950 + Number(days) * 86400000).toISOString().slice(0, 7);
}

function daysInMonth(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export async function extractDestineEra5Climate(params: {
  assetId: string;
  assetName: string;
  lat: number;
  lon: number;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineEra5ClimatePayload> {
  const apiKey = getDestineApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }
  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);
  const coords = await ensureEra5Coords(authHeader, fetchImpl);

  // Locate nearest 0.1 deg grid point (longitude in ERA5-Land is 0..360)
  const targetLon = params.lon < 0 ? params.lon + 360 : params.lon;
  let latIdx = 0;
  let bestLat = Infinity;
  for (let i = 0; i < coords.lats.length; i++) {
    const d = Math.abs(coords.lats[i] - params.lat);
    if (d < bestLat) {
      bestLat = d;
      latIdx = i;
    }
  }
  let lonIdx = 0;
  let bestLon = Infinity;
  for (let i = 0; i < coords.lons.length; i++) {
    const d = Math.abs(coords.lons[i] - targetLon);
    if (d < bestLon) {
      bestLon = d;
      lonIdx = i;
    }
  }

  const gridLat = Number(coords.lats[latIdx].toFixed(2));
  const rawLon = coords.lons[lonIdx];
  const gridLon = Number((rawLon > 180 ? rawLon - 360 : rawLon).toFixed(2));
  const cacheKey = `${gridLat.toFixed(1)},${gridLon.toFixed(1)}`;
  const cachedEntry = cachedClimateByGridKey.get(cacheKey);
  if (cachedEntry && Date.now() < cachedEntry.expiresAt) {
    return {
      ...cachedEntry.payload,
      assetId: params.assetId,
      assetName: params.assetName,
      cached: true,
    };
  }

  const cY = Math.floor(latIdx / coords.yChunkLen);
  const lY = latIdx % coords.yChunkLen;
  const cX = Math.floor(lonIdx / coords.xChunkLen);
  const lX = lonIdx % coords.xChunkLen;
  const maxT = coords.daysSince1950.length - 1;
  const latestChunkT = Math.floor(maxT / coords.tChunkLen);
  const chunkIndices = latestChunkT > 0 ? [latestChunkT - 1, latestChunkT] : [latestChunkT];

  async function readChunkSeries(varName: 't2m' | 'tp', cT: number): Promise<Map<number, number>> {
    const url = `${DESTINE_ERA5_MONTHLY_URL}/${varName}/c/${cT}/${cY}/${cX}`;
    const res = await fetchWithTimeout(url, { headers: { Authorization: authHeader } }, fetchImpl, 20000);
    if (!res.ok) {
      throw new Error(`DestinE ERA5-Land ${varName} chunk fetch failed (HTTP ${res.status}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const blocksize = buf.readUInt32LE(8);
    const blockCache = new Map<number, Buffer>();
    const values = new Map<number, number>();
    const startT = cT * coords.tChunkLen;
    const endT = Math.min(coords.daysSince1950.length - 1, startT + coords.tChunkLen - 1);

    for (let tGlobal = startT; tGlobal <= endT; tGlobal++) {
      const lT = tGlobal - startT;
      const elemIdx = (lT * coords.yChunkLen + lY) * coords.xChunkLen + lX;
      const byteOff = elemIdx * 4;
      const bIdx = Math.floor(byteOff / blocksize);
      const inB = byteOff % blocksize;
      let block = blockCache.get(bIdx);
      if (!block) {
        block = decodeBloscZstdBlock(buf, bIdx);
        blockCache.set(bIdx, block);
      }
      const val = block.readFloatLE(inB);
      if (Number.isFinite(val)) {
        values.set(tGlobal, val);
      }
    }
    return values;
  }

  const [t2mChunks, tpChunks] = await Promise.all([
    Promise.all(chunkIndices.map((cT) => readChunkSeries('t2m', cT))),
    Promise.all(chunkIndices.map((cT) => readChunkSeries('tp', cT))),
  ]);

  const t2mAll = new Map<number, number>();
  t2mChunks.forEach((m) => m.forEach((v, k) => t2mAll.set(k, v)));
  const tpAll = new Map<number, number>();
  tpChunks.forEach((m) => m.forEach((v, k) => tpAll.set(k, v)));

  // Collect all valid months across the fetched ~20-year window
  const records: Array<{ tIdx: number; ym: string; monthNum: number; tempC: number; precipMm: number }> = [];
  const startGlobal = chunkIndices[0] * coords.tChunkLen;
  for (let t = startGlobal; t <= maxT; t++) {
    const t2mK = t2mAll.get(t);
    const tpM = tpAll.get(t);
    if (t2mK === undefined || tpM === undefined || !Number.isFinite(t2mK) || !Number.isFinite(tpM)) {
      continue;
    }
    // Filter out ERA5 missing fill values (3.4e38)
    if (t2mK > 400 || t2mK < 150 || tpM > 10 || tpM < -0.1) continue;
    const ym = daysSince1950ToYm(coords.daysSince1950[t]);
    const monthNum = Number(ym.slice(5, 7));
    const dim = daysInMonth(ym);
    records.push({
      tIdx: t,
      ym,
      monthNum,
      tempC: Number((t2mK - 273.15).toFixed(2)),
      // ERA5-Land monthly tp is mean daily precipitation in metres/day -> mm/month
      precipMm: Number(Math.max(0, tpM * 1000 * dim).toFixed(1)),
    });
  }

  if (records.length < 12) {
    throw new Error('Insufficient valid ERA5-Land monthly samples returned for this coordinate.');
  }

  const latest12 = records.slice(-12);
  const baselinePool = records.slice(0, -12);

  // Per-calendar-month baseline means across prior years
  const baseTempByCalMonth = new Map<number, number[]>();
  const basePrecipByCalMonth = new Map<number, number[]>();
  for (const r of baselinePool) {
    const tList = baseTempByCalMonth.get(r.monthNum) ?? [];
    tList.push(r.tempC);
    baseTempByCalMonth.set(r.monthNum, tList);
    const pList = basePrecipByCalMonth.get(r.monthNum) ?? [];
    pList.push(r.precipMm);
    basePrecipByCalMonth.set(r.monthNum, pList);
  }

  const months: DestineEra5MonthPoint[] = latest12.map((r) => {
    const tList = baseTempByCalMonth.get(r.monthNum);
    const pList = basePrecipByCalMonth.get(r.monthNum);
    const bTemp =
      tList && tList.length > 0
        ? Number((tList.reduce((a, b) => a + b, 0) / tList.length).toFixed(2))
        : null;
    const bPrecip =
      pList && pList.length > 0
        ? Number((pList.reduce((a, b) => a + b, 0) / pList.length).toFixed(1))
        : null;
    return {
      month: r.ym,
      tempC: r.tempC,
      precipMm: r.precipMm,
      baselineTempC: bTemp,
      baselinePrecipMm: bPrecip,
    };
  });

  const latest12MeanTempC = Number(
    (months.reduce((a, m) => a + m.tempC, 0) / months.length).toFixed(2)
  );
  const baseTempVals = months
    .map((m) => m.baselineTempC)
    .filter((v): v is number => v !== null);
  const baselineMeanTempC =
    baseTempVals.length === 12
      ? Number((baseTempVals.reduce((a, b) => a + b, 0) / 12).toFixed(2))
      : null;
  const tempAnomalyC =
    baselineMeanTempC !== null
      ? Number((latest12MeanTempC - baselineMeanTempC).toFixed(2))
      : null;

  const latest12TotalPrecipMm = Number(
    months.reduce((a, m) => a + m.precipMm, 0).toFixed(1)
  );
  const basePrecipVals = months
    .map((m) => m.baselinePrecipMm)
    .filter((v): v is number => v !== null);
  const baselineAnnualPrecipMm =
    basePrecipVals.length === 12
      ? Number(basePrecipVals.reduce((a, b) => a + b, 0).toFixed(1))
      : null;
  const precipAnomalyPct =
    baselineAnnualPrecipMm !== null && baselineAnnualPrecipMm > 0
      ? Number(
          (((latest12TotalPrecipMm - baselineAnnualPrecipMm) / baselineAnnualPrecipMm) * 100).toFixed(1)
        )
      : null;

  const baselineStartYm = baselinePool[0]?.ym ?? latest12[0].ym;
  const baselineEndYm = baselinePool[baselinePool.length - 1]?.ym ?? latest12[0].ym;

  // Derive realistic Simulation Lab scenario stress from the DestinE ERA5-Land anomaly
  const derivedTempDelta = Number(Math.max(1.0, Math.min(8.0, (tempAnomalyC ?? 1.5) + 2.0)).toFixed(1));
  const isWet = (precipAnomalyPct ?? 0) > 15;
  const derivedRainMm = isWet ? 42 : 0;
  const derivedDuration = isWet ? 4 : 21;
  const derivedHorizon = isWet ? 14 : 21;

  const payload: DestineEra5ClimatePayload = {
    assetId: params.assetId,
    assetName: params.assetName,
    datasetId: 'era5-land-monthly-v0',
    datasetUrl: DESTINE_ERA5_MONTHLY_URL,
    gridLat,
    gridLon,
    latestMonth: latest12[latest12.length - 1].ym,
    baselinePeriod: `${baselineStartYm} to ${baselineEndYm}`,
    latest12MeanTempC,
    baselineMeanTempC,
    tempAnomalyC,
    latest12TotalPrecipMm,
    baselineAnnualPrecipMm,
    precipAnomalyPct,
    months,
    recommendedScenario: {
      name: `Climate Anomaly Stress (${params.assetId})`,
      rainMmPerDay: derivedRainMm,
      tempDeltaC: derivedTempDelta,
      durationDays: derivedDuration,
      horizonDays: derivedHorizon,
    },
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  cachedClimateByGridKey.set(cacheKey, {
    expiresAt: Date.now() + CLIMATE_CACHE_TTL_MS,
    payload,
  });
  return payload;
}

let cachedBotswanaOuterRing: number[][] | null | undefined = undefined;

function getBotswanaOuterRing(): number[][] | null {
  if (cachedBotswanaOuterRing !== undefined) return cachedBotswanaOuterRing;
  try {
    const filePath = path.resolve(process.cwd(), 'public', 'geo', 'botswana-adm0.geojson');
    if (!fs.existsSync(filePath)) {
      cachedBotswanaOuterRing = null;
      return null;
    }
    const geo = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      features?: Array<{
        properties?: { shapeISO?: string; ADM0_A3?: string; shapeName?: string };
        geometry?: { type?: string; coordinates?: unknown };
      }>;
    };
    const bwa = geo.features?.find(
      (f) =>
        f.properties?.shapeISO === 'BWA' ||
        f.properties?.ADM0_A3 === 'BWA' ||
        /botswana/i.test(String(f.properties?.shapeName || ''))
    );
    const coords = bwa?.geometry?.coordinates as number[][][] | undefined;
    const outer = bwa?.geometry?.type === 'Polygon' && Array.isArray(coords?.[0]) ? coords[0] : null;
    cachedBotswanaOuterRing = outer;
    return outer;
  } catch {
    cachedBotswanaOuterRing = null;
    return null;
  }
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function cellTouchesBotswana(lon: number, lat: number, halfDeg: number, ring: number[][] | null): boolean {
  if (!ring) {
    return lat >= -26.95 && lat <= -17.75 && lon >= 19.95 && lon <= 29.45;
  }
  if (pointInRing(lon, lat, ring)) return true;
  const eps = halfDeg * 0.85;
  return (
    pointInRing(lon - eps, lat - eps, ring) ||
    pointInRing(lon + eps, lat - eps, ring) ||
    pointInRing(lon + eps, lat + eps, ring) ||
    pointInRing(lon - eps, lat + eps, ring)
  );
}

/**
 * Streams a Botswana-wide 0.5-deg spatial climate heatmap grid from DestinE Earth Data Hub's
 * era5-land-monthly-v0.zarr (latest 12 months vs ~10-20 year baseline).
 */
export async function extractDestineEra5Grid(opts?: {
  forceRefresh?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineEra5GridPayload> {
  if (!opts?.forceRefresh && cachedGrid && Date.now() < cachedGrid.expiresAt) {
    return { ...cachedGrid.payload, cached: true };
  }

  const apiKey = getDestineApiKey(opts?.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);
  const coords = await ensureEra5Coords(authHeader, fetchImpl);

  const bwaRing = getBotswanaOuterRing();
  const resolutionDeg = 0.5;
  const halfDeg = resolutionDeg / 2;
  const stride = 5; // 5 * 0.1° = 0.5°

  interface SamplePoint {
    cellId: string;
    latIdx: number;
    lonIdx: number;
    cY: number;
    lY: number;
    cX: number;
    lX: number;
    lat: number;
    lon: number;
  }

  const samples: SamplePoint[] = [];
  const chunkCoordsNeeded = new Map<string, { cY: number; cX: number }>();

  for (let latIdx = 0; latIdx < coords.lats.length; latIdx += stride) {
    const lat = Number(coords.lats[latIdx].toFixed(2));
    if (lat < -27.2 || lat > -17.5) continue;
    for (let lonIdx = 0; lonIdx < coords.lons.length; lonIdx += stride) {
      const rawLon = coords.lons[lonIdx];
      const lon = Number((rawLon > 180 ? rawLon - 360 : rawLon).toFixed(2));
      if (lon < 19.7 || lon > 29.6) continue;
      if (!cellTouchesBotswana(lon, lat, halfDeg, bwaRing)) continue;

      const cY = Math.floor(latIdx / coords.yChunkLen);
      const lY = latIdx % coords.yChunkLen;
      const cX = Math.floor(lonIdx / coords.xChunkLen);
      const lX = lonIdx % coords.xChunkLen;
      chunkCoordsNeeded.set(`${cY}/${cX}`, { cY, cX });

      samples.push({
        cellId: `DE_${lat.toFixed(1)}_${lon.toFixed(1)}`,
        latIdx,
        lonIdx,
        cY,
        lY,
        cX,
        lX,
        lat,
        lon,
      });
    }
  }

  if (samples.length === 0) {
    throw new Error('No Botswana ERA5-Land spatial grid cells matched the coordinate index.');
  }

  const maxT = coords.daysSince1950.length - 1;
  const latestChunkT = Math.floor(maxT / coords.tChunkLen);
  const chunkIndices = latestChunkT > 0 ? [latestChunkT - 1, latestChunkT] : [latestChunkT];
  const startGlobal = chunkIndices[0] * coords.tChunkLen;

  // Fetch all required spatial-temporal chunks once in parallel
  const chunkBuffers = new Map<string, Buffer>();
  const fetchJobs: Promise<void>[] = [];
  for (const varName of ['t2m', 'tp'] as const) {
    for (const cT of chunkIndices) {
      for (const { cY, cX } of chunkCoordsNeeded.values()) {
        const key = `${varName}:${cT}:${cY}:${cX}`;
        const url = `${DESTINE_ERA5_MONTHLY_URL}/${varName}/c/${cT}/${cY}/${cX}`;
        fetchJobs.push(
          fetchWithTimeout(url, { headers: { Authorization: authHeader } }, fetchImpl, 25000).then(
            async (res) => {
              if (!res.ok) {
                throw new Error(
                  `DestinE ERA5-Land ${varName} grid chunk (${cT}/${cY}/${cX}) failed (HTTP ${res.status}).`
                );
              }
              chunkBuffers.set(key, Buffer.from(await res.arrayBuffer()));
            }
          )
        );
      }
    }
  }
  await Promise.all(fetchJobs);

  // Decompress only the Blosc blocks touched by our grid samples
  const decodedBlocks = new Map<string, Buffer>();
  function readSampleValue(varName: 't2m' | 'tp', sample: SamplePoint, tGlobal: number): number | null {
    const cT = Math.floor(tGlobal / coords.tChunkLen);
    const lT = tGlobal - cT * coords.tChunkLen;
    const chunkKey = `${varName}:${cT}:${sample.cY}:${sample.cX}`;
    const buf = chunkBuffers.get(chunkKey);
    if (!buf) return null;
    const blocksize = buf.readUInt32LE(8);
    const elemIdx = (lT * coords.yChunkLen + sample.lY) * coords.xChunkLen + sample.lX;
    const byteOff = elemIdx * 4;
    const bIdx = Math.floor(byteOff / blocksize);
    const inB = byteOff % blocksize;
    const bKey = `${chunkKey}:${bIdx}`;
    let block = decodedBlocks.get(bKey);
    if (!block) {
      block = decodeBloscZstdBlock(buf, bIdx);
      decodedBlocks.set(bKey, block);
    }
    const val = block.readFloatLE(inB);
    return Number.isFinite(val) ? val : null;
  }

  // Precompute ym, monthNum, daysInMonth per tGlobal
  const timeMeta: Array<{ tGlobal: number; ym: string; monthNum: number; dim: number }> = [];
  for (let t = startGlobal; t <= maxT; t++) {
    const ym = daysSince1950ToYm(coords.daysSince1950[t]);
    timeMeta.push({
      tGlobal: t,
      ym,
      monthNum: Number(ym.slice(5, 7)),
      dim: daysInMonth(ym),
    });
  }

  const cells: DestineGridCellRecord[] = [];
  let baselineStartYm = timeMeta[0]?.ym ?? '';
  let baselineEndYm = timeMeta[0]?.ym ?? '';
  let latestMonth = timeMeta[timeMeta.length - 1]?.ym ?? '';

  for (const sample of samples) {
    const series: Array<{ ym: string; monthNum: number; tempC: number; precipMm: number }> = [];
    for (const tm of timeMeta) {
      const t2mK = readSampleValue('t2m', sample, tm.tGlobal);
      const tpM = readSampleValue('tp', sample, tm.tGlobal);
      if (t2mK === null || tpM === null) continue;
      if (t2mK > 400 || t2mK < 150 || tpM > 10 || tpM < -0.1) continue;
      series.push({
        ym: tm.ym,
        monthNum: tm.monthNum,
        tempC: Number((t2mK - 273.15).toFixed(2)),
        precipMm: Number(Math.max(0, tpM * 1000 * tm.dim).toFixed(1)),
      });
    }
    if (series.length < 12) continue;

    const latest12 = series.slice(-12);
    const baselinePool = series.slice(0, -12);
    if (baselinePool.length > 0) {
      baselineStartYm = baselinePool[0].ym;
      baselineEndYm = baselinePool[baselinePool.length - 1].ym;
    }
    latestMonth = latest12[latest12.length - 1].ym;

    const baseTempByMonth = new Map<number, number[]>();
    const basePrecipByMonth = new Map<number, number[]>();
    for (const r of baselinePool) {
      const tl = baseTempByMonth.get(r.monthNum) ?? [];
      tl.push(r.tempC);
      baseTempByMonth.set(r.monthNum, tl);
      const pl = basePrecipByMonth.get(r.monthNum) ?? [];
      pl.push(r.precipMm);
      basePrecipByMonth.set(r.monthNum, pl);
    }

    const tempC = Number((latest12.reduce((a, m) => a + m.tempC, 0) / 12).toFixed(2));
    const precipMm = Number(latest12.reduce((a, m) => a + m.precipMm, 0).toFixed(1));

    const monthBaseTemps: number[] = [];
    const monthBasePrecips: number[] = [];
    for (const r of latest12) {
      const tl = baseTempByMonth.get(r.monthNum);
      if (tl && tl.length > 0) {
        monthBaseTemps.push(tl.reduce((a, b) => a + b, 0) / tl.length);
      }
      const pl = basePrecipByMonth.get(r.monthNum);
      if (pl && pl.length > 0) {
        monthBasePrecips.push(pl.reduce((a, b) => a + b, 0) / pl.length);
      }
    }

    const baselineTempC =
      monthBaseTemps.length === 12
        ? Number((monthBaseTemps.reduce((a, b) => a + b, 0) / 12).toFixed(2))
        : null;
    const tempAnomalyC =
      baselineTempC !== null ? Number((tempC - baselineTempC).toFixed(2)) : null;

    const baselinePrecipMm =
      monthBasePrecips.length === 12
        ? Number(monthBasePrecips.reduce((a, b) => a + b, 0).toFixed(1))
        : null;
    const precipAnomalyPct =
      baselinePrecipMm !== null && baselinePrecipMm > 0
        ? Number((((precipMm - baselinePrecipMm) / baselinePrecipMm) * 100).toFixed(1))
        : null;

    cells.push({
      cellId: sample.cellId,
      lat: sample.lat,
      lon: sample.lon,
      west: Number((sample.lon - halfDeg).toFixed(3)),
      south: Number((sample.lat - halfDeg).toFixed(3)),
      east: Number((sample.lon + halfDeg).toFixed(3)),
      north: Number((sample.lat + halfDeg).toFixed(3)),
      tempC,
      baselineTempC,
      tempAnomalyC,
      precipMm,
      baselinePrecipMm,
      precipAnomalyPct,
    });
  }

  if (cells.length === 0) {
    throw new Error('DestinE ERA5-Land spatial grid returned zero valid land cells for Botswana.');
  }

  const meanTempC = Number(
    (cells.reduce((acc, c) => acc + c.tempC, 0) / cells.length).toFixed(2)
  );
  const anomVals = cells.map((c) => c.tempAnomalyC).filter((v): v is number => v !== null);
  const meanTempAnomalyC =
    anomVals.length > 0
      ? Number((anomVals.reduce((a, b) => a + b, 0) / anomVals.length).toFixed(2))
      : null;
  const maxTempC = Number(Math.max(...cells.map((c) => c.tempC)).toFixed(2));
  const minTempC = Number(Math.min(...cells.map((c) => c.tempC)).toFixed(2));
  const meanAnnualPrecipMm = Number(
    (cells.reduce((acc, c) => acc + c.precipMm, 0) / cells.length).toFixed(1)
  );
  const pAnomVals = cells.map((c) => c.precipAnomalyPct).filter((v): v is number => v !== null);
  const meanPrecipAnomalyPct =
    pAnomVals.length > 0
      ? Number((pAnomVals.reduce((a, b) => a + b, 0) / pAnomVals.length).toFixed(1))
      : null;

  const payload: DestineEra5GridPayload = {
    datasetId: 'era5-land-monthly-v0',
    datasetUrl: DESTINE_ERA5_MONTHLY_URL,
    resolutionDeg,
    latestMonth,
    baselinePeriod: `${baselineStartYm} to ${baselineEndYm}`,
    cellCount: cells.length,
    summary: {
      meanTempC,
      meanTempAnomalyC,
      maxTempC,
      minTempC,
      meanAnnualPrecipMm,
      meanPrecipAnomalyPct,
    },
    cells,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  cachedGrid = {
    expiresAt: Date.now() + GRID_CACHE_TTL_MS,
    payload,
  };
  recordDestineRequestSuccess('era5-land-monthly');
  return payload;
}

/**
 * Extracts extended ERA5-Land monthly variables (t2m, tp, swvl1, ro, ssrd, u10, v10, e, pev)
 * for regional sector intelligence (Agriculture, Renewable Energy, Mining, Hydrology).
 */
export async function extractDestineEra5MultiVar(params: {
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineEra5MultiVarPayload> {
  const apiKey = getDestineApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }
  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);
  const coords = await ensureEra5Coords(authHeader, fetchImpl);

  const targetLon = params.lon < 0 ? params.lon + 360 : params.lon;
  let latIdx = 0;
  let bestLat = Infinity;
  for (let i = 0; i < coords.lats.length; i++) {
    const d = Math.abs(coords.lats[i] - params.lat);
    if (d < bestLat) {
      bestLat = d;
      latIdx = i;
    }
  }
  let lonIdx = 0;
  let bestLon = Infinity;
  for (let i = 0; i < coords.lons.length; i++) {
    const d = Math.abs(coords.lons[i] - targetLon);
    if (d < bestLon) {
      bestLon = d;
      lonIdx = i;
    }
  }

  const gridLat = Number(coords.lats[latIdx].toFixed(2));
  const rawLon = coords.lons[lonIdx];
  const gridLon = Number((rawLon > 180 ? rawLon - 360 : rawLon).toFixed(2));
  const cacheKey = `${gridLat.toFixed(1)},${gridLon.toFixed(1)}`;
  const cachedEntry = cachedMultiVarByGridKey.get(cacheKey);
  if (cachedEntry && Date.now() < cachedEntry.expiresAt) {
    return {
      ...cachedEntry.payload,
      targetId: params.targetId,
      targetName: params.targetName,
      cached: true,
    };
  }

  const cY = Math.floor(latIdx / coords.yChunkLen);
  const lY = latIdx % coords.yChunkLen;
  const cX = Math.floor(lonIdx / coords.xChunkLen);
  const lX = lonIdx % coords.xChunkLen;
  const maxT = coords.daysSince1950.length - 1;
  const latestChunkT = Math.floor(maxT / coords.tChunkLen);
  const chunkIndices = latestChunkT > 0 ? [latestChunkT - 1, latestChunkT] : [latestChunkT];
  const startGlobal = chunkIndices[0] * coords.tChunkLen;

  const VARS = ['t2m', 'tp', 'swvl1', 'ro', 'ssrd', 'u10', 'v10', 'e', 'pev'] as const;
  type Era5Var = (typeof VARS)[number];

  async function readVarSeries(varName: Era5Var): Promise<Map<number, number> | null> {
    try {
      const series = new Map<number, number>();
      const chunkResults = await Promise.all(
        chunkIndices.map(async (cT) => {
          const url = `${DESTINE_ERA5_MONTHLY_URL}/${varName}/c/${cT}/${cY}/${cX}`;
          const res = await fetchWithTimeout(url, { headers: { Authorization: authHeader } }, fetchImpl, 22000);
          if (!res.ok) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          const blocksize = buf.readUInt32LE(8);
          const blockCache = new Map<number, Buffer>();
          const startT = cT * coords.tChunkLen;
          const endT = Math.min(maxT, startT + coords.tChunkLen - 1);
          const pts: Array<[number, number]> = [];
          for (let tGlobal = startT; tGlobal <= endT; tGlobal++) {
            const lT = tGlobal - startT;
            const elemIdx = (lT * coords.yChunkLen + lY) * coords.xChunkLen + lX;
            const byteOff = elemIdx * 4;
            const bIdx = Math.floor(byteOff / blocksize);
            const inB = byteOff % blocksize;
            let block = blockCache.get(bIdx);
            if (!block) {
              block = decodeBloscZstdBlock(buf, bIdx);
              blockCache.set(bIdx, block);
            }
            const val = block.readFloatLE(inB);
            if (Number.isFinite(val) && Math.abs(val) < 1e20) {
              pts.push([tGlobal, val]);
            }
          }
          return pts;
        })
      );
      for (const pts of chunkResults) {
        if (!pts) return null;
        for (const [k, v] of pts) series.set(k, v);
      }
      return series;
    } catch {
      return null;
    }
  }

  const resolvedVars = await Promise.all(VARS.map(async (v) => [v, await readVarSeries(v)] as const));
  const byVar = new Map<Era5Var, Map<number, number>>();
  const availableVariables: string[] = [];
  const missingVariables: string[] = [];
  for (const [v, m] of resolvedVars) {
    if (m && m.size >= 12) {
      byVar.set(v, m);
      availableVariables.push(v);
    } else {
      missingVariables.push(v);
    }
  }

  const t2mMap = byVar.get('t2m');
  const tpMap = byVar.get('tp');
  if (!t2mMap || !tpMap) {
    throw new Error('ERA5-Land multi-variable extraction failed on core temperature/precipitation variables.');
  }

  interface RawMonthRow {
    ym: string;
    monthNum: number;
    tempC: number;
    precipMm: number;
    soilMoistureM3m3: number | null;
    runoffMm: number | null;
    solarKwhM2Day: number | null;
    evapMm: number | null;
    pevMm: number | null;
    windSpeed10mMs: number | null;
  }

  const records: RawMonthRow[] = [];
  for (let t = startGlobal; t <= maxT; t++) {
    const t2mK = t2mMap.get(t);
    const tpM = tpMap.get(t);
    if (t2mK === undefined || tpM === undefined) continue;
    if (t2mK > 400 || t2mK < 150 || tpM > 10 || tpM < -0.1) continue;

    const ym = daysSince1950ToYm(coords.daysSince1950[t]);
    const monthNum = Number(ym.slice(5, 7));
    const dim = daysInMonth(ym);

    const swvl = byVar.get('swvl1')?.get(t);
    const ro = byVar.get('ro')?.get(t);
    const ssrd = byVar.get('ssrd')?.get(t);
    const u10 = byVar.get('u10')?.get(t);
    const v10 = byVar.get('v10')?.get(t);
    const ev = byVar.get('e')?.get(t);
    const pev = byVar.get('pev')?.get(t);

    records.push({
      ym,
      monthNum,
      tempC: Number((t2mK - 273.15).toFixed(2)),
      precipMm: Number(Math.max(0, tpM * 1000 * dim).toFixed(1)),
      soilMoistureM3m3:
        swvl !== undefined && swvl >= 0 && swvl <= 1 ? Number(swvl.toFixed(3)) : null,
      runoffMm:
        ro !== undefined && ro >= -0.05 && ro < 5 ? Number(Math.max(0, ro * 1000 * dim).toFixed(2)) : null,
      solarKwhM2Day:
        ssrd !== undefined && ssrd >= 0 && ssrd < 5e7 ? Number((ssrd / 3_600_000).toFixed(2)) : null,
      evapMm:
        ev !== undefined && Math.abs(ev) < 1 ? Number((Math.abs(ev) * 1000 * dim).toFixed(1)) : null,
      pevMm:
        pev !== undefined && Math.abs(pev) < 2 ? Number((Math.abs(pev) * 1000 * dim).toFixed(1)) : null,
      windSpeed10mMs:
        u10 !== undefined && v10 !== undefined && Math.hypot(u10, v10) < 60
          ? Number(Math.hypot(u10, v10).toFixed(2))
          : null,
    });
  }

  if (records.length < 12) {
    throw new Error('Insufficient valid ERA5-Land multi-variable monthly samples.');
  }

  const latest12 = records.slice(-12);
  const baselinePool = records.slice(0, -12);

  const baseT = new Map<number, number[]>();
  const baseP = new Map<number, number[]>();
  const baseSw = new Map<number, number[]>();
  for (const r of baselinePool) {
    const tl = baseT.get(r.monthNum) ?? [];
    tl.push(r.tempC);
    baseT.set(r.monthNum, tl);
    const pl = baseP.get(r.monthNum) ?? [];
    pl.push(r.precipMm);
    baseP.set(r.monthNum, pl);
    if (r.soilMoistureM3m3 !== null) {
      const sl = baseSw.get(r.monthNum) ?? [];
      sl.push(r.soilMoistureM3m3);
      baseSw.set(r.monthNum, sl);
    }
  }

  const months: Era5MultiVarMonthPoint[] = latest12.map((r) => {
    const tl = baseT.get(r.monthNum);
    const pl = baseP.get(r.monthNum);
    const sl = baseSw.get(r.monthNum);
    return {
      month: r.ym,
      tempC: r.tempC,
      precipMm: r.precipMm,
      soilMoistureM3m3: r.soilMoistureM3m3,
      runoffMm: r.runoffMm,
      solarKwhM2Day: r.solarKwhM2Day,
      evapMm: r.evapMm,
      pevMm: r.pevMm,
      windSpeed10mMs: r.windSpeed10mMs,
      baselineTempC: tl?.length ? Number((tl.reduce((a, b) => a + b, 0) / tl.length).toFixed(2)) : null,
      baselinePrecipMm: pl?.length ? Number((pl.reduce((a, b) => a + b, 0) / pl.length).toFixed(1)) : null,
      baselineSoilMoistureM3m3: sl?.length
        ? Number((sl.reduce((a, b) => a + b, 0) / sl.length).toFixed(3))
        : null,
    };
  });

  const meanTempC = Number((months.reduce((a, m) => a + m.tempC, 0) / months.length).toFixed(2));
  const bTempVals = months.map((m) => m.baselineTempC).filter((v): v is number => v !== null);
  const baseMeanTemp = bTempVals.length === 12 ? bTempVals.reduce((a, b) => a + b, 0) / 12 : null;
  const tempAnomalyC = baseMeanTemp !== null ? Number((meanTempC - baseMeanTemp).toFixed(2)) : null;

  const annualPrecipMm = Number(months.reduce((a, m) => a + m.precipMm, 0).toFixed(1));
  const bPrecipVals = months.map((m) => m.baselinePrecipMm).filter((v): v is number => v !== null);
  const baseAnnualPrecip = bPrecipVals.length === 12 ? bPrecipVals.reduce((a, b) => a + b, 0) : null;
  const precipAnomalyPct =
    baseAnnualPrecip !== null && baseAnnualPrecip > 0
      ? Number((((annualPrecipMm - baseAnnualPrecip) / baseAnnualPrecip) * 100).toFixed(1))
      : null;

  const swVals = months.map((m) => m.soilMoistureM3m3).filter((v): v is number => v !== null);
  const meanSoilMoistureM3m3 = swVals.length
    ? Number((swVals.reduce((a, b) => a + b, 0) / swVals.length).toFixed(3))
    : null;
  const bSwVals = months.map((m) => m.baselineSoilMoistureM3m3).filter((v): v is number => v !== null);
  const baseMeanSw = bSwVals.length ? bSwVals.reduce((a, b) => a + b, 0) / bSwVals.length : null;
  const soilMoistureAnomalyPct =
    meanSoilMoistureM3m3 !== null && baseMeanSw !== null && baseMeanSw > 0
      ? Number((((meanSoilMoistureM3m3 - baseMeanSw) / baseMeanSw) * 100).toFixed(1))
      : null;

  const roVals = months.map((m) => m.runoffMm).filter((v): v is number => v !== null);
  const annualRunoffMm = roVals.length ? Number(roVals.reduce((a, b) => a + b, 0).toFixed(1)) : null;

  const solVals = months.map((m) => m.solarKwhM2Day).filter((v): v is number => v !== null);
  const meanSolarKwhM2Day = solVals.length
    ? Number((solVals.reduce((a, b) => a + b, 0) / solVals.length).toFixed(2))
    : null;
  const annualSolarKwhM2 =
    meanSolarKwhM2Day !== null ? Number((meanSolarKwhM2Day * 365).toFixed(0)) : null;

  const wVals = months.map((m) => m.windSpeed10mMs).filter((v): v is number => v !== null);
  const meanWindSpeed10mMs = wVals.length
    ? Number((wVals.reduce((a, b) => a + b, 0) / wVals.length).toFixed(2))
    : null;

  const dryMonthsLatest12 = months.filter((m) => m.precipMm < 15).length;
  // Austral wet season in Botswana: Oct-Mar (10,11,12,01,02,03); dry season: Apr-Sep
  const wetSeasonPrecipMm = Number(
    months
      .filter((m) => {
        const mo = Number(m.month.slice(5, 7));
        return mo >= 10 || mo <= 3;
      })
      .reduce((a, m) => a + m.precipMm, 0)
      .toFixed(1)
  );
  const drySeasonPrecipMm = Number((annualPrecipMm - wetSeasonPrecipMm).toFixed(1));

  const evVals = months.map((m) => m.evapMm).filter((v): v is number => v !== null);
  const annualEvapMm = evVals.length === 12 ? evVals.reduce((a, b) => a + b, 0) : null;
  const netWaterBalanceMm =
    annualEvapMm !== null ? Number((annualPrecipMm - annualEvapMm - (annualRunoffMm ?? 0)).toFixed(1)) : null;

  const baselineStartYm = baselinePool[0]?.ym ?? latest12[0].ym;
  const baselineEndYm = baselinePool[baselinePool.length - 1]?.ym ?? latest12[0].ym;

  const payload: DestineEra5MultiVarPayload = {
    targetId: params.targetId,
    targetName: params.targetName,
    gridLat,
    gridLon,
    nativeGridCellBounds: [
      Number((gridLon - 0.05).toFixed(3)),
      Number((gridLat - 0.05).toFixed(3)),
      Number((gridLon + 0.05).toFixed(3)),
      Number((gridLat + 0.05).toFixed(3)),
    ],
    latestMonth: latest12[latest12.length - 1].ym,
    baselinePeriod: `${baselineStartYm} to ${baselineEndYm}`,
    months,
    summary: {
      meanTempC,
      tempAnomalyC,
      annualPrecipMm,
      precipAnomalyPct,
      meanSoilMoistureM3m3,
      soilMoistureAnomalyPct,
      annualRunoffMm,
      meanSolarKwhM2Day,
      annualSolarKwhM2,
      meanWindSpeed10mMs,
      dryMonthsLatest12,
      wetSeasonPrecipMm,
      drySeasonPrecipMm,
      netWaterBalanceMm,
    },
    availableVariables,
    missingVariables,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  cachedMultiVarByGridKey.set(cacheKey, {
    expiresAt: Date.now() + CLIMATE_CACHE_TTL_MS,
    payload,
  });
  recordDestineRequestSuccess('era5-land-monthly');
  return payload;
}
