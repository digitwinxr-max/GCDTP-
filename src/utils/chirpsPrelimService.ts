import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { AOI_REGISTRY } from '../data/aoiRegistry.ts';
import {
  CHIRPS_DEA_S3_HTTPS_BASE,
  CHIRPS_PRELIM_BASE_URL,
  CHIRPS_V3_SOURCE_COOP_BASE,
  buildChirpsAssetUrl,
  resolveActiveChirpsConfig,
  type ChirpsDatasetVersion,
  type ChirpsDistributionConfig,
} from '../data/chirpsConfig.ts';
import type {
  ChirpsAssetExposureRow,
  ChirpsCatchmentCell,
  ChirpsCatchmentRainfallStatus,
  ChirpsDailyPoint,
  ChirpsMonthlyPoint,
  ChirpsRainfallAnalyticsPayload,
  ChirpsRasterMetadata,
  GeoJsonPolygonGeometry,
  TwinAsset,
} from '../types/gcdtp.ts';

const CHIRPS_DISCOVERY_CACHE_MS = 15 * 60 * 1000;
const CHIRPS_DATA_CACHE_MS = 30 * 60 * 1000;
// Verified Botswana ADM0 bounding envelope (geoBoundaries gbOpen ADM0 BWA)
const BOTSWANA_BBOX: [number, number, number, number] = [19.99, -26.91, 29.37, -17.78];

export interface DiscoveredChirpsItem {
  id: string;
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly' | 'chirps-sat-daily';
  filename: string;
  url: string;
  observationDate: string; // YYYY-MM-DD or YYYY-MM
  version: ChirpsDatasetVersion;
}

interface ParsedCogTile {
  tc: number;
  tr: number;
  colOrigin: number;
  rowOrigin: number;
  floats: Float32Array;
}

interface ParsedBotswanaRaster {
  metadata: ChirpsRasterMetadata;
  tileW: number;
  tileH: number;
  tiles: ParsedCogTile[];
}

const discoveryCache = new Map<string, { items: DiscoveredChirpsItem[]; expiresAt: number }>();
const rasterCache = new Map<string, { raster: ParsedBotswanaRaster; expiresAt: number }>();
const catchmentCache = new Map<
  string,
  { payload: ChirpsCatchmentRainfallStatus; expiresAt: number }
>();
const analyticsCache = new Map<
  string,
  { payload: ChirpsRainfallAnalyticsPayload; expiresAt: number }
>();
let inFlightCatchment: Promise<ChirpsCatchmentRainfallStatus> | null = null;

// Cached geoBoundaries BWA ADM0 polygon for strict Botswana territory masking
let cachedBotswanaAdm0: {
  geometry: GeoJsonPolygonGeometry;
  source: string;
} | null | undefined = undefined;

function getBotswanaAdm0Boundary(): {
  geometry: GeoJsonPolygonGeometry;
  source: string;
} | null {
  if (cachedBotswanaAdm0 !== undefined) return cachedBotswanaAdm0;
  try {
    const filePath = path.resolve(process.cwd(), 'public', 'geo', 'botswana-adm0.geojson');
    if (!fs.existsSync(filePath)) {
      cachedBotswanaAdm0 = null;
      return null;
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      features?: Array<{
        properties?: { shapeISO?: string; boundarySource?: string };
        geometry?: GeoJsonPolygonGeometry;
      }>;
    };
    const bwa = raw.features?.find(
      (f) => String(f.properties?.shapeISO || '').toUpperCase() === 'BWA'
    );
    if (bwa?.geometry) {
      cachedBotswanaAdm0 = {
        geometry: bwa.geometry,
        source: `${bwa.properties?.boundarySource || 'geoBoundaries gbOpen ADM0'} (public/geo/botswana-adm0.geojson)`,
      };
      return cachedBotswanaAdm0;
    }
  } catch {
    // Fallback to bounding-box flag if geojson unavailable
  }
  cachedBotswanaAdm0 = null;
  return null;
}

export function cosineLatWeight(latDeg: number): number {
  const rad = (latDeg * Math.PI) / 180;
  return Math.max(0.01, Math.cos(rad));
}

export function computeAreaWeightedMean(
  samples: Array<{ value: number; latDeg: number }>
): number | null {
  let wSum = 0;
  let totalW = 0;
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const w = cosineLatWeight(s.latDeg);
    wSum += s.value * w;
    totalW += w;
  }
  return totalW > 0 ? wSum / totalW : null;
}

export function isIncompleteCalendarMonth(
  monthYm: string,
  latestDailyDate: string | null
): boolean {
  if (!latestDailyDate || !/^\d{4}-\d{2}$/.test(monthYm)) return false;
  if (!latestDailyDate.startsWith(monthYm)) return false;
  const [yrStr, moStr] = monthYm.split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr);
  const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const latestDay = Number(latestDailyDate.slice(8, 10));
  return Number.isFinite(latestDay) && latestDay < daysInMonth;
}

/**
 * Reverses TIFF Predictor 3 (floating-point horizontal byte differencing + big-endian
 * plane interleaving) into little-endian IEEE 754 Float32 values.
 */
export function unpredictFloat32Predictor3(
  raw: Buffer,
  tileW: number,
  tileH: number
): Float32Array {
  const rowBytes = tileW * 4;
  const floats = new Float32Array(tileW * tileH);
  const rowBuf = Buffer.allocUnsafe(rowBytes);
  const sampleBuf = Buffer.allocUnsafe(4);

  for (let rr = 0; rr < tileH; rr++) {
    const base = rr * rowBytes;
    if (base + rowBytes > raw.length) break;
    raw.copy(rowBuf, 0, base, base + rowBytes);
    for (let i = 1; i < rowBytes; i++) {
      rowBuf[i] = (rowBuf[i] + rowBuf[i - 1]) & 0xff;
    }
    for (let c = 0; c < tileW; c++) {
      sampleBuf[3] = rowBuf[c];
      sampleBuf[2] = rowBuf[tileW + c];
      sampleBuf[1] = rowBuf[tileW * 2 + c];
      sampleBuf[0] = rowBuf[tileW * 3 + c];
      floats[rr * tileW + c] = sampleBuf.readFloatLE(0);
    }
  }
  return floats;
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonRings(lon: number, lat: number, rings: number[][][]): boolean {
  if (rings.length === 0 || !pointInRing(lon, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(lon, lat, rings[i])) return false;
  }
  return true;
}

export function pointInPolygonGeometry(
  lon: number,
  lat: number,
  geometry: GeoJsonPolygonGeometry
): boolean {
  if (geometry.type === 'Polygon') {
    return pointInPolygonRings(lon, lat, geometry.coordinates);
  }
  return geometry.coordinates.some((polyRings) => pointInPolygonRings(lon, lat, polyRings));
}

function resolveDeaAssetUrl(href: string): string {
  if (href.startsWith('s3://deafrica-input-datasets/')) {
    return `${CHIRPS_DEA_S3_HTTPS_BASE}${href.slice('s3://deafrica-input-datasets/'.length)}`;
  }
  return href;
}

async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  timeoutMs = 11000,
  retries = 2
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          'User-Agent': 'GCDTP-SpatialIntelligence/2.1 (Botswana Climate Twin)',
          ...(init?.headers ?? {}),
        },
        signal: controller.signal,
      });
      clearTimeout(tid);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(tid);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('CHIRPS upstream request failed.');
}

async function fetchRangeBuffer(url: string, start: number, end: number): Promise<Buffer> {
  const res = await fetchWithRetry(
    url,
    { headers: { Range: `bytes=${start}-${end}` } },
    11000,
    2
  );
  if (res.status !== 206 && res.status !== 200) {
    throw new Error(`HTTP ${res.status} reading CHIRPS GeoTIFF byte range.`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status === 200 && buf.length > end - start + 1) {
    return buf.subarray(start, end + 1);
  }
  return buf;
}

async function probeLatestChirpsV3Dates(limit = 14): Promise<DiscoveredChirpsItem[]> {
  const results: DiscoveredChirpsItem[] = [];
  // Probe backwards from today (UTC) allowing up to 75 days back for pentad publication lag
  const now = new Date();
  const candidates: string[] = [];
  for (let d = 0; d < 75 && candidates.length < 75; d++) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d));
    const ym = dt.toISOString().slice(0, 10);
    candidates.push(ym);
  }

  let anchorIdx = -1;
  // Step by 5 days first to locate the most recent published pentad quickly
  for (let i = 0; i < candidates.length; i += 5) {
    const dateStr = candidates[i];
    const url = buildChirpsAssetUrl('rainfall_chirps_daily', dateStr, 'v3.0');
    const res = await fetchWithRetry(url, { method: 'HEAD' }, 5000, 0).catch(() => null);
    if (res?.ok) {
      anchorIdx = i;
      break;
    }
  }
  if (anchorIdx === -1) {
    throw new Error('No recent CHIRPS v3.0 SAT daily COGs located within the last 75 days.');
  }

  // Refine forward day-by-day from anchorIdx
  let latestIdx = anchorIdx;
  for (let i = anchorIdx - 1; i >= Math.max(0, anchorIdx - 5); i--) {
    const dateStr = candidates[i];
    const url = buildChirpsAssetUrl('rainfall_chirps_daily', dateStr, 'v3.0');
    const res = await fetchWithRetry(url, { method: 'HEAD' }, 4000, 0).catch(() => null);
    if (res?.ok) latestIdx = i;
  }

  for (let i = latestIdx; i < Math.min(candidates.length, latestIdx + limit); i++) {
    const dateStr = candidates[i];
    const url = buildChirpsAssetUrl('rainfall_chirps_daily', dateStr, 'v3.0');
    const filename = url.split('/').pop() || `chirps-v3.0.sat.${dateStr}.tif`;
    results.push({
      id: `chirps-v3-sat-${dateStr}`,
      collection: 'chirps-sat-daily',
      filename,
      url,
      observationDate: dateStr,
      version: 'v3.0',
    });
  }
  return results;
}

export async function discoverRecentChirpsItems(
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly',
  limit = 14,
  configOverride?: ChirpsDistributionConfig
): Promise<DiscoveredChirpsItem[]> {
  const cfg = configOverride ?? resolveActiveChirpsConfig();
  const cacheKey = `${cfg.version}:${collection}:${limit}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  if (cfg.version === 'v3.0') {
    if (collection === 'rainfall_chirps_monthly') {
      throw new Error('No verified CHIRPS v3.0 monthly COG mirror is configured.');
    }
    const items = await probeLatestChirpsV3Dates(limit);
    discoveryCache.set(cacheKey, { items, expiresAt: Date.now() + CHIRPS_DISCOVERY_CACHE_MS });
    return items;
  }

  const stacUrl = cfg.stacSearchUrl ?? CHIRPS_PRELIM_BASE_URL;
  const res = await fetchWithRetry(
    stacUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collections: [collection],
        limit,
        sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      }),
    },
    12000,
    2
  );

  if (!res.ok) {
    throw new Error(`DE Africa STAC CHIRPS query returned HTTP ${res.status}.`);
  }

  const payload = (await res.json()) as {
    features?: Array<{
      id?: string;
      properties?: { datetime?: string };
      assets?: Record<string, { href?: string }>;
    }>;
  };

  const items: DiscoveredChirpsItem[] = [];
  for (const feat of payload.features ?? []) {
    const dt = feat.properties?.datetime;
    const rawHref =
      feat.assets?.rainfall?.href ?? Object.values(feat.assets ?? {})[0]?.href ?? '';
    if (!feat.id || !dt || !rawHref) continue;
    const url = resolveDeaAssetUrl(rawHref);
    const filename = url.split('/').pop() || feat.id;
    const observationDate =
      collection === 'rainfall_chirps_monthly' ? dt.slice(0, 7) : dt.slice(0, 10);
    items.push({
      id: feat.id,
      collection,
      filename,
      url,
      observationDate,
      version: 'v2.0',
    });
  }

  if (items.length === 0) {
    throw new Error(`No ${collection} items returned by STAC catalog.`);
  }

  if (discoveryCache.size >= 16) {
    const oldest = discoveryCache.keys().next().value;
    if (oldest) discoveryCache.delete(oldest);
  }
  discoveryCache.set(cacheKey, {
    items,
    expiresAt: Date.now() + CHIRPS_DISCOVERY_CACHE_MS,
  });

  return items;
}

export async function discoverLatestChirpsPrelimFile(): Promise<{
  filename: string;
  url: string;
  observationDate: string;
}> {
  const items = await discoverRecentChirpsItems('rainfall_chirps_daily', 1);
  return {
    filename: items[0].filename,
    url: items[0].url,
    observationDate: items[0].observationDate,
  };
}

function readTagNumber(buf: Buffer, entryOffset: number, type: number, cnt: number): number {
  if (cnt !== 1) return buf.readUInt32LE(entryOffset + 8);
  if (type === 3) return buf.readUInt16LE(entryOffset + 8);
  if (type === 4) return buf.readUInt32LE(entryOffset + 8);
  return buf.readUInt32LE(entryOffset + 8);
}

/**
 * Fetches and decodes all COG tiles intersecting the target bbox (single-tile for
 * DE Africa v2.0 Africa domain, multi-tile stitched for global CHIRPS v3.0 SAT).
 * Parses GDAL_NODATA (tag 42113) and supports DEFLATE with predictor=1 or predictor=3.
 */
export async function fetchBotswanaCogRaster(
  url: string,
  bbox: [number, number, number, number] = BOTSWANA_BBOX
): Promise<ParsedBotswanaRaster> {
  const cached = rasterCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.raster;
  }

  let hdrBuf = await fetchRangeBuffer(url, 0, 8191);
  if (hdrBuf[0] !== 0x49 || hdrBuf[1] !== 0x49 || hdrBuf.readUInt16LE(2) !== 42) {
    throw new Error('Unsupported CHIRPS TIFF header (expected little-endian classic TIFF).');
  }

  const ifdOffset = hdrBuf.readUInt32LE(4);
  if (ifdOffset <= 8) {
    throw new Error('Invalid CHIRPS TIFF IFD offset.');
  }
  if (ifdOffset + 512 > hdrBuf.length) {
    hdrBuf = await fetchRangeBuffer(url, 0, ifdOffset + 4095);
  }

  const tagCount = hdrBuf.readUInt16LE(ifdOffset);
  const tags: Record<number, { type: number; cnt: number; val: number; off: number }> = {};
  for (let i = 0; i < tagCount; i++) {
    const off = ifdOffset + 2 + i * 12;
    const tagId = hdrBuf.readUInt16LE(off);
    const type = hdrBuf.readUInt16LE(off + 2);
    const cnt = hdrBuf.readUInt32LE(off + 4);
    const val = readTagNumber(hdrBuf, off, type, cnt);
    tags[tagId] = { type, cnt, val, off };
  }

  const width = tags[256]?.val ?? 0;
  const height = tags[257]?.val ?? 0;
  const bitsPerSample = tags[258]?.val ?? 0;
  const compression = tags[259]?.val ?? 0;
  const sampleFormat = tags[339]?.val ?? 1;
  const predictor = tags[317]?.val ?? 1;
  const tileW = tags[322]?.val ?? 0;
  const tileH = tags[323]?.val ?? 0;
  const tileOffsetsTag = tags[324];
  const tileCountsTag = tags[325];
  const pixelScaleTag = tags[33550];
  const tiepointTag = tags[33922];
  const nodataTag = tags[42113];

  if (
    width <= 0 ||
    height <= 0 ||
    bitsPerSample !== 32 ||
    compression !== 8 ||
    sampleFormat !== 3 ||
    (predictor !== 1 && predictor !== 3) ||
    tileW <= 0 ||
    tileH <= 0 ||
    !tileOffsetsTag ||
    !tileCountsTag ||
    !pixelScaleTag ||
    !tiepointTag
  ) {
    throw new Error(
      `Unsupported CHIRPS COG layout (w=${width}, h=${height}, comp=${compression}, pred=${predictor}, tile=${tileW}x${tileH}).`
    );
  }

  const maxNeededHeaderOffset = Math.max(
    pixelScaleTag.val + 24,
    tiepointTag.val + 48,
    tileOffsetsTag.val + tileOffsetsTag.cnt * 4,
    tileCountsTag.val + tileCountsTag.cnt * 4,
    nodataTag && nodataTag.cnt > 4 ? nodataTag.val + nodataTag.cnt : 0
  );
  if (maxNeededHeaderOffset > hdrBuf.length) {
    hdrBuf = await fetchRangeBuffer(url, 0, maxNeededHeaderOffset + 255);
  }

  let nodataValue = -9999;
  if (nodataTag) {
    const rawStr =
      nodataTag.cnt <= 4
        ? hdrBuf.subarray(nodataTag.off + 8, nodataTag.off + 8 + nodataTag.cnt).toString('ascii')
        : hdrBuf.subarray(nodataTag.val, nodataTag.val + Math.max(0, nodataTag.cnt - 1)).toString('ascii');
    const parsedNd = Number(rawStr.replace(/\0/g, '').trim());
    if (Number.isFinite(parsedNd)) nodataValue = parsedNd;
  }

  const scaleX = hdrBuf.readDoubleLE(pixelScaleTag.val);
  const scaleY = hdrBuf.readDoubleLE(pixelScaleTag.val + 8);
  const tieLon = hdrBuf.readDoubleLE(tiepointTag.val + 24);
  const tieLat = hdrBuf.readDoubleLE(tiepointTag.val + 32);

  // Determine all tiles intersecting Botswana bbox
  const [west, south, east, north] = bbox;
  const colMin = Math.max(0, Math.floor((west - tieLon) / scaleX));
  const colMax = Math.min(width - 1, Math.floor((east - tieLon) / scaleX));
  const rowMin = Math.max(0, Math.floor((tieLat - north) / scaleY));
  const rowMax = Math.min(height - 1, Math.floor((tieLat - south) / scaleY));

  const tcStart = Math.floor(colMin / tileW);
  const tcEnd = Math.floor(colMax / tileW);
  const trStart = Math.floor(rowMin / tileH);
  const trEnd = Math.floor(rowMax / tileH);
  const tilesAcross = Math.ceil(width / tileW);

  const coords: Array<{ tc: number; tr: number }> = [];
  for (let tr = trStart; tr <= trEnd; tr++) {
    for (let tc = tcStart; tc <= tcEnd; tc++) {
      coords.push({ tc, tr });
    }
  }

  const tiles = await Promise.all(
    coords.map(async ({ tc, tr }) => {
      const tileIdx = tr * tilesAcross + tc;
      const tileByteOffset = hdrBuf.readUInt32LE(tileOffsetsTag.val + tileIdx * 4);
      const tileByteLen = hdrBuf.readUInt32LE(tileCountsTag.val + tileIdx * 4);
      const compressedTile = await fetchRangeBuffer(
        url,
        tileByteOffset,
        tileByteOffset + tileByteLen - 1
      );
      const rawTile = inflateSync(compressedTile);
      let floats: Float32Array;
      if (predictor === 3) {
        floats = unpredictFloat32Predictor3(rawTile, tileW, tileH);
      } else {
        const count = Math.floor(rawTile.length / 4);
        floats = new Float32Array(count);
        for (let i = 0; i < count; i++) {
          floats[i] = rawTile.readFloatLE(i * 4);
        }
      }
      return {
        tc,
        tr,
        colOrigin: tc * tileW,
        rowOrigin: tr * tileH,
        floats,
      } satisfies ParsedCogTile;
    })
  );

  const raster: ParsedBotswanaRaster = {
    metadata: {
      width,
      height,
      scaleXDeg: Number(scaleX.toFixed(6)),
      scaleYDeg: Number(scaleY.toFixed(6)),
      tieLon: Number(tieLon.toFixed(4)),
      tieLat: Number(tieLat.toFixed(4)),
      crs: 'EPSG:4326',
      nodataValue,
      compression,
      predictor,
      tileSize: `${tileW}×${tileH}`,
      tilesLoaded: tiles.length,
    },
    tileW,
    tileH,
    tiles,
  };

  if (rasterCache.size >= 140) {
    const oldest = rasterCache.keys().next().value;
    if (oldest) rasterCache.delete(oldest);
  }
  rasterCache.set(url, { raster, expiresAt: Date.now() + CHIRPS_DATA_CACHE_MS });
  return raster;
}

function isValidRainfallPixel(v: number, nodataValue: number): boolean {
  if (!Number.isFinite(v)) return false;
  if (Math.abs(v - nodataValue) < 1e-3) return false;
  if (v < 0 || v > 5000) return false;
  return true;
}

function readRasterPixel(
  raster: ParsedBotswanaRaster,
  row: number,
  col: number
): number | null {
  for (const tile of raster.tiles) {
    const lr = row - tile.rowOrigin;
    const lc = col - tile.colOrigin;
    if (lr >= 0 && lr < raster.tileH && lc >= 0 && lc < raster.tileW) {
      const v = tile.floats[lr * raster.tileW + lc];
      return isValidRainfallPixel(v, raster.metadata.nodataValue) ? v : null;
    }
  }
  return null;
}

function sampleRasterAtLonLat(
  raster: ParsedBotswanaRaster,
  lon: number,
  lat: number
): number | null {
  const row = Math.floor((raster.metadata.tieLat - lat) / raster.metadata.scaleYDeg);
  const col = Math.floor((lon - raster.metadata.tieLon) / raster.metadata.scaleXDeg);
  const val = readRasterPixel(raster, row, col);
  return val !== null ? Number(val.toFixed(2)) : null;
}

export function computeBotswanaStatsAndGrid(
  raster: ParsedBotswanaRaster,
  stepCells = 5 // 5 × 0.05° = 0.25° derived display grid
): {
  meanMm: number;
  maxMm: number;
  minMm: number;
  validCells: number;
  nodataCells: number;
  wetCells: number;
  boundaryMasked: boolean;
  boundarySource: string;
  cells: ChirpsCatchmentCell[];
} {
  const adm0 = getBotswanaAdm0Boundary();
  const [west, south, east, north] = BOTSWANA_BBOX;
  const rowStart = Math.max(
    0,
    Math.floor((raster.metadata.tieLat - north) / raster.metadata.scaleYDeg)
  );
  const rowEnd = Math.min(
    raster.metadata.height - 1,
    Math.floor((raster.metadata.tieLat - south) / raster.metadata.scaleYDeg)
  );
  const colStart = Math.max(
    0,
    Math.floor((west - raster.metadata.tieLon) / raster.metadata.scaleXDeg)
  );
  const colEnd = Math.min(
    raster.metadata.width - 1,
    Math.floor((east - raster.metadata.tieLon) / raster.metadata.scaleXDeg)
  );

  let weightedSum = 0;
  let totalWeight = 0;
  let validCells = 0;
  let nodataCells = 0;
  let wetCells = 0;
  let maxMm = -Infinity;
  let minMm = Infinity;
  const cells: ChirpsCatchmentCell[] = [];

  for (let r = rowStart; r <= rowEnd; r += stepCells) {
    for (let c = colStart; c <= colEnd; c += stepCells) {
      let blockWSum = 0;
      let blockW = 0;
      let blockCnt = 0;

      for (let dr = 0; dr < stepCells && r + dr <= rowEnd; dr++) {
        const rr = r + dr;
        const pLat = raster.metadata.tieLat - (rr + 0.5) * raster.metadata.scaleYDeg;
        const w = cosineLatWeight(pLat);
        for (let dc = 0; dc < stepCells && c + dc <= colEnd; dc++) {
          const cc = c + dc;
          const pLon = raster.metadata.tieLon + (cc + 0.5) * raster.metadata.scaleXDeg;

          // Mask strictly inside Botswana ADM0 polygon when available
          if (adm0 && !pointInPolygonGeometry(pLon, pLat, adm0.geometry)) {
            continue;
          }

          const v = readRasterPixel(raster, rr, cc);
          if (v === null) {
            nodataCells++;
            continue;
          }

          blockWSum += v * w;
          blockW += w;
          blockCnt++;
          weightedSum += v * w;
          totalWeight += w;
          validCells++;
          if (v >= 0.1) wetCells++;
          maxMm = Math.max(maxMm, v);
          minMm = Math.min(minMm, v);
        }
      }

      if (blockCnt > 0 && blockW > 0) {
        const blockMean = Number((blockWSum / blockW).toFixed(2));
        const cellNorth = Number(
          (raster.metadata.tieLat - r * raster.metadata.scaleYDeg).toFixed(4)
        );
        const cellSouth = Number(
          (raster.metadata.tieLat - (r + stepCells) * raster.metadata.scaleYDeg).toFixed(4)
        );
        const cellWest = Number(
          (raster.metadata.tieLon + c * raster.metadata.scaleXDeg).toFixed(4)
        );
        const cellEast = Number(
          (raster.metadata.tieLon + (c + stepCells) * raster.metadata.scaleXDeg).toFixed(4)
        );
        cells.push({
          west: cellWest,
          south: cellSouth,
          east: cellEast,
          north: cellNorth,
          valueMm: blockMean,
        });
      }
    }
  }

  return {
    meanMm: totalWeight > 0 ? Number((weightedSum / totalWeight).toFixed(2)) : 0,
    maxMm: validCells > 0 ? Number(maxMm.toFixed(2)) : 0,
    minMm: validCells > 0 ? Number(minMm.toFixed(2)) : 0,
    validCells,
    nodataCells,
    wetCells,
    boundaryMasked: Boolean(adm0),
    boundarySource: adm0?.source ?? 'Rectangular bbox fallback (19.99–29.37°E, 26.91–17.78°S)',
    cells,
  };
}

function extractCatchmentCells(
  raster: ParsedBotswanaRaster,
  geometry: GeoJsonPolygonGeometry,
  bbox: [number, number, number, number]
): {
  meanMm: number;
  maxMm: number;
  minMm: number;
  validCells: number;
  nodataCells: number;
  polygonCellsTotal: number;
  wetCells: number;
  gridBounds: [number, number, number, number];
  cells: ChirpsCatchmentCell[];
} {
  const [west, south, east, north] = bbox;
  const rowStart = Math.max(
    0,
    Math.floor((raster.metadata.tieLat - north) / raster.metadata.scaleYDeg)
  );
  const rowEnd = Math.min(
    raster.metadata.height - 1,
    Math.floor((raster.metadata.tieLat - south) / raster.metadata.scaleYDeg)
  );
  const colStart = Math.max(
    0,
    Math.floor((west - raster.metadata.tieLon) / raster.metadata.scaleXDeg)
  );
  const colEnd = Math.min(
    raster.metadata.width - 1,
    Math.floor((east - raster.metadata.tieLon) / raster.metadata.scaleXDeg)
  );

  const cells: ChirpsCatchmentCell[] = [];
  let weightedSum = 0;
  let totalWeight = 0;
  let maxMm = -Infinity;
  let minMm = Infinity;
  let validCells = 0;
  let nodataCells = 0;
  let polygonCellsTotal = 0;
  let wetCells = 0;
  let gridWest = Infinity;
  let gridSouth = Infinity;
  let gridEast = -Infinity;
  let gridNorth = -Infinity;

  for (let row = rowStart; row <= rowEnd; row++) {
    const cellNorth = Number((raster.metadata.tieLat - row * raster.metadata.scaleYDeg).toFixed(5));
    const cellSouth = Number(
      (raster.metadata.tieLat - (row + 1) * raster.metadata.scaleYDeg).toFixed(5)
    );
    const latCenter = (cellNorth + cellSouth) / 2;
    const w = cosineLatWeight(latCenter);

    for (let col = colStart; col <= colEnd; col++) {
      const cellWest = Number((raster.metadata.tieLon + col * raster.metadata.scaleXDeg).toFixed(5));
      const cellEast = Number(
        (raster.metadata.tieLon + (col + 1) * raster.metadata.scaleXDeg).toFixed(5)
      );
      const lonCenter = (cellWest + cellEast) / 2;

      if (!pointInPolygonGeometry(lonCenter, latCenter, geometry)) continue;

      polygonCellsTotal++;
      const valueMm = readRasterPixel(raster, row, col);
      if (valueMm === null) {
        nodataCells++;
        continue;
      }

      const roundedMm = Number(valueMm.toFixed(2));
      validCells++;
      if (roundedMm >= 0.1) wetCells++;
      weightedSum += roundedMm * w;
      totalWeight += w;
      maxMm = Math.max(maxMm, roundedMm);
      minMm = Math.min(minMm, roundedMm);
      gridWest = Math.min(gridWest, cellWest);
      gridSouth = Math.min(gridSouth, cellSouth);
      gridEast = Math.max(gridEast, cellEast);
      gridNorth = Math.max(gridNorth, cellNorth);

      cells.push({
        west: cellWest,
        south: cellSouth,
        east: cellEast,
        north: cellNorth,
        valueMm: roundedMm,
      });
    }
  }

  return {
    meanMm: totalWeight > 0 ? Number((weightedSum / totalWeight).toFixed(2)) : 0,
    maxMm: validCells > 0 ? Number(maxMm.toFixed(2)) : 0,
    minMm: validCells > 0 ? Number(minMm.toFixed(2)) : 0,
    validCells,
    nodataCells,
    polygonCellsTotal,
    wetCells,
    gridBounds: [gridWest, gridSouth, gridEast, gridNorth],
    cells,
  };
}

export async function getNotwaneChirpsPrelimRainfall(
  versionOverride?: string
): Promise<ChirpsCatchmentRainfallStatus> {
  const cfg = resolveActiveChirpsConfig(versionOverride);
  const catchmentAoi = AOI_REGISTRY.find((a) => a.id === 'hydrosheds-notwane-catchment');
  const retrievedAt = new Date().toISOString();

  if (!catchmentAoi || !catchmentAoi.geometry || !catchmentAoi.bbox) {
    return {
      status: 'unavailable',
      productName: cfg.productName,
      datasetVersion: cfg.version,
      productType: cfg.productType,
      publicationStatus: cfg.publicationStatus,
      label: 'Unavailable',
      units: cfg.units,
      aoiId: 'hydrosheds-notwane-catchment',
      aoiName: 'Notwane Upstream Catchment (HydroBASINS L7)',
      source: cfg.source,
      attribution: cfg.attribution,
      sourceUrl: cfg.stacSearchUrl ?? cfg.dailyBaseUrl,
      retrievedAt,
      cached: false,
      resolution: cfg.nativeResolution,
      nativeResolution: cfg.nativeResolution,
      analysisResolution: cfg.analysisResolution,
      temporalCoverage: cfg.temporalCoverage,
      retirementScheduleNote: cfg.retirementScheduleNote,
      aggregationMethod: 'HydroBASINS catchment geometry missing from AOI registry.',
      methodologyNote: cfg.methodologyNote,
      reason: 'Notwane catchment geometry is not configured in AOI registry.',
    };
  }

  if (!versionOverride && inFlightCatchment) {
    return inFlightCatchment;
  }

  const exec = (async () => {
    try {
      const [latest] = await discoverRecentChirpsItems('rainfall_chirps_daily', 1, cfg);
      const cacheKey = `${cfg.version}:${latest.filename}`;
      const cached = catchmentCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          ...cached.payload,
          cached: true,
        };
      }

      const raster = await fetchBotswanaCogRaster(latest.url);
      const catchmentStats = extractCatchmentCells(
        raster,
        catchmentAoi.geometry!,
        catchmentAoi.bbox!
      );

      if (catchmentStats.validCells === 0) {
        throw new Error(
          `No valid CHIRPS ${cfg.version} raster cells found inside ${catchmentAoi.name} polygon for ${latest.observationDate}.`
        );
      }

      const regional = computeBotswanaStatsAndGrid(raster, 5);
      const obsMs = Date.parse(`${latest.observationDate}T00:00:00Z`);
      const ageDays = Math.max(0, Number(((Date.now() - obsMs) / 86400000).toFixed(1)));
      const isStale = ageDays > cfg.staleAgeDays;

      const fresh: ChirpsCatchmentRainfallStatus = {
        status: isStale ? 'stale' : 'ok',
        productName: cfg.productName,
        datasetVersion: cfg.version,
        productType: cfg.productType,
        publicationStatus: cfg.publicationStatus,
        label: isStale ? `Archive (Lag > ${cfg.staleAgeDays}d)` : `CHIRPS ${cfg.version} Live Archive`,
        units: cfg.units,
        aoiId: 'hydrosheds-notwane-catchment',
        aoiName: catchmentAoi.name,
        source: cfg.source,
        attribution: cfg.attribution,
        sourceUrl: latest.url,
        filename: latest.filename,
        observationDate: latest.observationDate,
        ageDays,
        retrievedAt: new Date().toISOString(),
        cached: false,
        resolution: `${cfg.nativeResolution} native`,
        nativeResolution: cfg.nativeResolution,
        analysisResolution: cfg.analysisResolution,
        boundaryMaskSource: regional.boundarySource,
        rasterMetadata: raster.metadata,
        temporalCoverage: cfg.temporalCoverage,
        retirementScheduleNote: cfg.retirementScheduleNote,
        aggregationMethod: `Cosine-latitude area-weighted mean depth (mm/day) over ${catchmentStats.validCells} valid native 0.05° pixels inside Notwane Catchment (${catchmentStats.nodataCells} nodata excluded) and ${regional.cells.length} derived 0.25° Botswana ADM0-masked blocks (${regional.validCells} valid native pixels, ${regional.nodataCells} nodata excluded).`,
        methodologyNote: cfg.methodologyNote,
        reason: isStale
          ? `Latest published CHIRPS ${cfg.version} daily file (${latest.observationDate}) is ${ageDays} days old (> ${cfg.staleAgeDays}d threshold).`
          : `Loaded official CHIRPS ${cfg.version} daily rainfall depth for ${latest.observationDate} (${ageDays}d lag).`,
        summary: {
          meanMm: catchmentStats.meanMm,
          maxMm: catchmentStats.maxMm,
          minMm: catchmentStats.minMm,
          validCells: catchmentStats.validCells,
          nodataCells: catchmentStats.nodataCells,
          polygonCellsTotal: catchmentStats.polygonCellsTotal,
          wetCells: catchmentStats.wetCells,
          areaWeighted: true,
        },
        gridBounds: catchmentStats.gridBounds,
        cells: catchmentStats.cells,
        regionalSummary: {
          meanMm: regional.meanMm,
          maxMm: regional.maxMm,
          minMm: regional.minMm,
          validCells: regional.validCells,
          nodataCells: regional.nodataCells,
          wetCells: regional.wetCells,
          areaWeighted: true,
          boundaryMasked: regional.boundaryMasked,
          resolutionLabel: '0.25° derived 5×5 block mean (cos(lat)-weighted, ADM0-masked from 0.05° native)',
        },
        regionalCells: regional.cells,
      };

      if (catchmentCache.size >= 8) {
        const oldest = catchmentCache.keys().next().value;
        if (oldest) catchmentCache.delete(oldest);
      }
      catchmentCache.set(cacheKey, {
        payload: fresh,
        expiresAt: Date.now() + CHIRPS_DATA_CACHE_MS,
      });

      return fresh;
    } catch (err) {
      return {
        status: 'unavailable',
        productName: cfg.productName,
        datasetVersion: cfg.version,
        productType: cfg.productType,
        publicationStatus: cfg.publicationStatus,
        label: 'Unavailable',
        units: cfg.units,
        aoiId: 'hydrosheds-notwane-catchment',
        aoiName: catchmentAoi.name,
        source: cfg.source,
        attribution: cfg.attribution,
        sourceUrl: cfg.stacSearchUrl ?? cfg.dailyBaseUrl,
        retrievedAt: new Date().toISOString(),
        cached: false,
        resolution: cfg.nativeResolution,
        nativeResolution: cfg.nativeResolution,
        analysisResolution: cfg.analysisResolution,
        temporalCoverage: cfg.temporalCoverage,
        retirementScheduleNote: cfg.retirementScheduleNote,
        aggregationMethod:
          'Polygon aggregation aborted because CHIRPS endpoint could not be read reliably.',
        methodologyNote: cfg.methodologyNote,
        reason:
          err instanceof Error
            ? `CHIRPS rainfall feed unavailable: ${err.message}`
            : 'CHIRPS rainfall feed unavailable.',
      } satisfies ChirpsCatchmentRainfallStatus;
    } finally {
      if (!versionOverride) inFlightCatchment = null;
    }
  })();

  if (!versionOverride) inFlightCatchment = exec;
  return exec;
}

async function runWithPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runner()));
  return results;
}

export async function getBotswanaChirpsAnalytics(
  assets: TwinAsset[],
  options?: {
    assetId?: string;
    days?: number;
    months?: number;
    version?: string;
    forceRefresh?: boolean;
  }
): Promise<ChirpsRainfallAnalyticsPayload> {
  const cfg = resolveActiveChirpsConfig(options?.version);
  const targetAsset =
    assets.find((a) => a.id === options?.assetId) ??
    assets.find((a) => a.id === 'WAT-002') ??
    assets[0];
  const assetId = targetAsset?.id ?? 'WAT-002';
  const assetName = targetAsset?.name ?? 'Gaborone Dam';
  const daysLimit = Math.min(30, Math.max(7, options?.days ?? 14));
  const monthsLimit = Math.min(12, Math.max(6, options?.months ?? 12));
  const cacheKey = `${cfg.version}:${assetId}:${daysLimit}:${monthsLimit}`;

  if (!options?.forceRefresh) {
    const cached = analyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.payload, cached: true };
    }
  }

  try {
    const dailyDesc = await discoverRecentChirpsItems('rainfall_chirps_daily', daysLimit, cfg);
    const dailyItems = [...dailyDesc].reverse(); // chronological
    const monthlyDesc =
      cfg.monthlyCollection && cfg.version === 'v2.0'
        ? await discoverRecentChirpsItems('rainfall_chirps_monthly', monthsLimit, cfg)
        : [];
    const monthlyItems = [...monthlyDesc].reverse();

    const [dailyRasters, monthlyRasters] = await Promise.all([
      runWithPool(dailyItems, 6, async (item) => ({
        item,
        raster: await fetchBotswanaCogRaster(item.url),
      })),
      runWithPool(monthlyItems, 6, async (item) => ({
        item,
        raster: await fetchBotswanaCogRaster(item.url),
      })),
    ]);

    // Fetch multi-year baseline tiles strictly when configured for the active version
    const baselineByMonth = new Map<string, ParsedBotswanaRaster[]>();
    if (cfg.baselineYears.length > 0 && monthlyItems.length > 0) {
      const uniqueCalendarMonths = Array.from(
        new Set(monthlyItems.map((m) => m.observationDate.slice(5, 7)))
      );
      const baselineUrls: Array<{ mm: string; year: number; url: string }> = [];
      for (const mm of uniqueCalendarMonths) {
        for (const yr of cfg.baselineYears) {
          baselineUrls.push({
            mm,
            year: yr,
            url: buildChirpsAssetUrl('rainfall_chirps_monthly', `${yr}-${mm}`, cfg.version),
          });
        }
      }
      const baselineSettled = await runWithPool(baselineUrls, 8, async (entry) => {
        try {
          const raster = await fetchBotswanaCogRaster(entry.url);
          return { mm: entry.mm, raster };
        } catch {
          return null;
        }
      });
      for (const row of baselineSettled) {
        if (!row) continue;
        const list = baselineByMonth.get(row.mm) ?? [];
        list.push(row.raster);
        baselineByMonth.set(row.mm, list);
      }
    }

    // Build Daily Series (mm/day depth & cumulative depth in mm)
    let cumAsset = 0;
    let cumBotswana = 0;
    let assetValidDays = 0;
    let latestRegionalCells: ChirpsCatchmentCell[] = [];
    let latestBoundarySource = 'geoBoundaries gbOpen ADM0';
    let botswanaPeakMm = 0;

    const dailySeries: ChirpsDailyPoint[] = dailyRasters.map(({ item, raster }, idx) => {
      const reg = computeBotswanaStatsAndGrid(raster, 5);
      if (idx === dailyRasters.length - 1) {
        latestRegionalCells = reg.cells;
        latestBoundarySource = reg.boundarySource;
      }
      botswanaPeakMm = Math.max(botswanaPeakMm, reg.maxMm);
      const assetMm = targetAsset
        ? sampleRasterAtLonLat(raster, targetAsset.lon, targetAsset.lat)
        : null;
      if (assetMm !== null) {
        cumAsset += assetMm;
        assetValidDays++;
      }
      cumBotswana += reg.meanMm;
      return {
        date: item.observationDate,
        assetMm,
        botswanaMeanMm: reg.meanMm,
        botswanaMaxMm: reg.maxMm,
        cumulativeAssetMm: assetValidDays > 0 ? Number(cumAsset.toFixed(2)) : null,
        cumulativeBotswanaMm: Number(cumBotswana.toFixed(2)),
        assetValid: assetMm !== null,
      };
    });

    const latestDailyDate = dailyItems[dailyItems.length - 1]?.observationDate ?? null;
    const latestMonth = monthlyItems[monthlyItems.length - 1]?.observationDate ?? null;
    const incompleteMonths: string[] = [];

    // Build Monthly Series with STRICT matched-month baseline comparison (no mixing asset/national baselines)
    let asset12MoTotal = 0;
    let assetValidMonths = 0;
    let botswana12MoTotal = 0;
    let matchedAssetObsSum = 0;
    let matchedBaselineAssetSum = 0;
    let matchedAssetMonths = 0;
    const minBaselineSamplesPerMonth = 3;

    const monthlySeries: ChirpsMonthlyPoint[] = monthlyRasters.map(({ item, raster }) => {
      const reg = computeBotswanaStatsAndGrid(raster, 5);
      const assetMm = targetAsset
        ? sampleRasterAtLonLat(raster, targetAsset.lon, targetAsset.lat)
        : null;
      if (assetMm !== null) {
        asset12MoTotal += assetMm;
        assetValidMonths++;
      }
      botswana12MoTotal += reg.meanMm;

      const isIncomplete = isIncompleteCalendarMonth(item.observationDate, latestDailyDate);
      if (isIncomplete) incompleteMonths.push(item.observationDate);

      const calMm = item.observationDate.slice(5, 7);
      const baseRasters = baselineByMonth.get(calMm) ?? [];
      const assetSamples = targetAsset
        ? baseRasters
            .map((bt) => sampleRasterAtLonLat(bt, targetAsset.lon, targetAsset.lat))
            .filter((v): v is number => v !== null)
        : [];
      const bwaMeans = baseRasters.map((bt) => computeBotswanaStatsAndGrid(bt, 8).meanMm);

      const baselineAssetMm =
        assetSamples.length >= minBaselineSamplesPerMonth
          ? Number((assetSamples.reduce((s, v) => s + v, 0) / assetSamples.length).toFixed(2))
          : null;
      const baselineBotswanaMm =
        bwaMeans.length >= minBaselineSamplesPerMonth
          ? Number((bwaMeans.reduce((s, v) => s + v, 0) / bwaMeans.length).toFixed(2))
          : null;

      const insufficientMonthBaseline = baselineAssetMm === null;
      if (!isIncomplete && assetMm !== null && baselineAssetMm !== null) {
        matchedAssetObsSum += assetMm;
        matchedBaselineAssetSum += baselineAssetMm;
        matchedAssetMonths++;
      }

      const anomalyMm =
        !isIncomplete && assetMm !== null && baselineAssetMm !== null
          ? Number((assetMm - baselineAssetMm).toFixed(2))
          : null;
      const anomalyPct =
        anomalyMm !== null && baselineAssetMm !== null && baselineAssetMm > 1
          ? Number(((anomalyMm / baselineAssetMm) * 100).toFixed(1))
          : null;

      return {
        month: item.observationDate,
        assetMm,
        botswanaMeanMm: reg.meanMm,
        baselineAssetMm,
        baselineBotswanaMm,
        baselineSampleCount: assetSamples.length,
        anomalyMm,
        anomalyPct,
        isIncompleteMonth: isIncomplete,
        insufficientBaseline: insufficientMonthBaseline,
      };
    });

    // Asset-specific exposure (tracks valid counts; NEVER substitutes 0 for missing nodata)
    const latestDailyRaster = dailyRasters[dailyRasters.length - 1]?.raster;
    const latestMonthlyRaster = monthlyRasters[monthlyRasters.length - 1]?.raster;
    const minMatchedMonthsRequired = Math.max(3, Math.floor(monthlyRasters.length / 2));

    const assetExposure: ChirpsAssetExposureRow[] = assets.map((a) => {
      const latestDailyMm = latestDailyRaster
        ? sampleRasterAtLonLat(latestDailyRaster, a.lon, a.lat)
        : null;

      let accumDaily = 0;
      let validDailyCount = 0;
      for (const dt of dailyRasters) {
        const v = sampleRasterAtLonLat(dt.raster, a.lon, a.lat);
        if (v !== null) {
          accumDaily += v;
          validDailyCount++;
        }
      }

      const latestMonthMm = latestMonthlyRaster
        ? sampleRasterAtLonLat(latestMonthlyRaster, a.lon, a.lat)
        : null;

      let annualTotal = 0;
      let validMonthlyCount = 0;
      let matchedObs = 0;
      let matchedBase = 0;
      let matchedCount = 0;

      for (const mt of monthlyRasters) {
        const obs = sampleRasterAtLonLat(mt.raster, a.lon, a.lat);
        if (obs !== null) {
          annualTotal += obs;
          validMonthlyCount++;
        }
        const isInc = isIncompleteCalendarMonth(mt.item.observationDate, latestDailyDate);
        const baseRasters = baselineByMonth.get(mt.item.observationDate.slice(5, 7)) ?? [];
        const samples = baseRasters
          .map((bt) => sampleRasterAtLonLat(bt, a.lon, a.lat))
          .filter((v): v is number => v !== null);
        if (!isInc && obs !== null && samples.length >= minBaselineSamplesPerMonth) {
          matchedObs += obs;
          matchedBase += samples.reduce((s, v) => s + v, 0) / samples.length;
          matchedCount++;
        }
      }

      const hasSufficientBaseline = matchedCount >= minMatchedMonthsRequired && matchedBase > 5;
      const baselineAnnualMm = hasSufficientBaseline ? Number(matchedBase.toFixed(1)) : null;
      const anomalyPct = hasSufficientBaseline
        ? Number((((matchedObs - matchedBase) / matchedBase) * 100).toFixed(1))
        : null;

      return {
        assetId: a.id,
        assetName: a.name,
        sector: a.sector,
        lat: a.lat,
        lon: a.lon,
        latestDailyMm,
        accumulationDailyMm: validDailyCount > 0 ? Number(accumDaily.toFixed(1)) : null,
        validDailyCount,
        latestMonthMm,
        annualTotalMm: validMonthlyCount > 0 ? Number(annualTotal.toFixed(1)) : null,
        validMonthlyCount,
        baselineAnnualMm,
        baselineMatchedMonths: matchedCount,
        insufficientBaseline: !hasSufficientBaseline,
        anomalyPct,
      };
    });

    const obsMs = latestDailyDate ? Date.parse(`${latestDailyDate}T00:00:00Z`) : Date.now();
    const ageDays = Math.max(0, (Date.now() - obsMs) / 86400000);
    const status = ageDays > cfg.staleAgeDays ? 'stale' : 'ok';

    const hasTotalBaseline =
      matchedAssetMonths >= minMatchedMonthsRequired && matchedBaselineAssetSum > 5;
    const totalAnomalyMm = hasTotalBaseline
      ? Number((matchedAssetObsSum - matchedBaselineAssetSum).toFixed(1))
      : null;
    const totalAnomalyPct =
      hasTotalBaseline && totalAnomalyMm !== null
        ? Number(((totalAnomalyMm / matchedBaselineAssetSum) * 100).toFixed(1))
        : null;

    const payload: ChirpsRainfallAnalyticsPayload = {
      status,
      productName: cfg.productName,
      datasetVersion: cfg.version,
      productType: cfg.productType,
      publicationStatus: cfg.publicationStatus,
      migrationStatus: {
        activeVersion: cfg.version,
        v2RetirementNote: cfg.retirementScheduleNote,
        v3EndpointVerified: true,
        v3MonthlyMirrorAvailable: false,
        v3DailyMirrorUrl: CHIRPS_V3_SOURCE_COOP_BASE,
      },
      source: cfg.source,
      attribution: cfg.attribution,
      endpointUrl: cfg.stacSearchUrl ?? cfg.dailyBaseUrl,
      resolution: `${cfg.nativeResolution} native · ${cfg.analysisResolution} display`,
      nativeResolution: cfg.nativeResolution,
      analysisResolution: cfg.analysisResolution,
      boundaryMaskSource: latestBoundarySource,
      rasterMetadata: latestDailyRaster?.metadata,
      temporalCoverage: cfg.temporalCoverage,
      latestDailyDate,
      latestMonth,
      retrievedAt: new Date().toISOString(),
      cached: false,
      assetId,
      assetName,
      baselineYearsLabel:
        cfg.baselineYears.length > 0 && matchedAssetMonths > 0
          ? `${cfg.baselineYears[0]}–${cfg.baselineYears[cfg.baselineYears.length - 1]} (${cfg.baselineYears.length}-yr recent baseline)`
          : null,
      baselineMethodology: cfg.baselineMethodology,
      insufficientBaseline: !hasTotalBaseline,
      incompleteMonths,
      methodologyNote: cfg.methodologyNote,
      limitationNote: `${cfg.retirementScheduleNote} Values represent precipitation depth (mm or mm/day), never summed spatial totals. Pixel footprints are native 0.05° cells (~28–30 km² in Botswana), not point rain-gauge observations.`,
      error: null,
      dailySummary: {
        daysCount: dailySeries.length,
        assetValidDays,
        assetTotalMm: assetValidDays > 0 ? Number(cumAsset.toFixed(1)) : null,
        assetLatestMm: dailySeries[dailySeries.length - 1]?.assetMm ?? null,
        botswanaMeanTotalMm: Number(cumBotswana.toFixed(1)),
        botswanaLatestMeanMm: dailySeries[dailySeries.length - 1]?.botswanaMeanMm ?? null,
        botswanaPeakMm: Number(botswanaPeakMm.toFixed(1)),
      },
      monthlySummary: {
        monthsCount: monthlySeries.length,
        assetValidMonths,
        asset12MoTotalMm: assetValidMonths > 0 ? Number(asset12MoTotal.toFixed(1)) : null,
        botswana12MoMeanMm: monthlySeries.length > 0 ? Number(botswana12MoTotal.toFixed(1)) : null,
        baselineMatchedMonths: matchedAssetMonths,
        baseline12MoMeanMm: hasTotalBaseline ? Number(matchedBaselineAssetSum.toFixed(1)) : null,
        anomalyMm: totalAnomalyMm,
        anomalyPct: totalAnomalyPct,
      },
      dailySeries,
      monthlySeries,
      assetExposure,
      regionalCells: latestRegionalCells,
    };

    if (analyticsCache.size >= 20) {
      const oldest = analyticsCache.keys().next().value;
      if (oldest) analyticsCache.delete(oldest);
    }
    analyticsCache.set(cacheKey, {
      payload,
      expiresAt: Date.now() + CHIRPS_DATA_CACHE_MS,
    });

    return payload;
  } catch (err) {
    return {
      status: 'unavailable',
      productName: cfg.productName,
      datasetVersion: cfg.version,
      productType: cfg.productType,
      publicationStatus: cfg.publicationStatus,
      source: cfg.source,
      attribution: cfg.attribution,
      endpointUrl: cfg.stacSearchUrl ?? cfg.dailyBaseUrl,
      resolution: cfg.nativeResolution,
      nativeResolution: cfg.nativeResolution,
      analysisResolution: cfg.analysisResolution,
      temporalCoverage: cfg.temporalCoverage,
      latestDailyDate: null,
      latestMonth: null,
      retrievedAt: new Date().toISOString(),
      cached: false,
      assetId,
      assetName,
      baselineYearsLabel: null,
      baselineMethodology: cfg.baselineMethodology,
      insufficientBaseline: true,
      incompleteMonths: [],
      methodologyNote: cfg.methodologyNote,
      limitationNote: 'Official CHIRPS distribution endpoint unavailable.',
      error: err instanceof Error ? err.message : 'CHIRPS rainfall analytics failed.',
      dailySummary: {
        daysCount: 0,
        assetValidDays: 0,
        assetTotalMm: null,
        assetLatestMm: null,
        botswanaMeanTotalMm: null,
        botswanaLatestMeanMm: null,
        botswanaPeakMm: null,
      },
      monthlySummary: {
        monthsCount: 0,
        assetValidMonths: 0,
        asset12MoTotalMm: null,
        botswana12MoMeanMm: null,
        baselineMatchedMonths: 0,
        baseline12MoMeanMm: null,
        anomalyMm: null,
        anomalyPct: null,
      },
      dailySeries: [],
      monthlySeries: [],
      assetExposure: [],
      regionalCells: [],
    };
  }
}
