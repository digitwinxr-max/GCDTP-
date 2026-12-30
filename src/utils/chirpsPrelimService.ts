import { inflateSync } from 'node:zlib';
import { AOI_REGISTRY } from '../data/aoiRegistry.ts';
import {
  CHIRPS_DEA_S3_HTTPS_BASE,
  CHIRPS_PRELIM_BASE_URL,
  CHIRPS_PRELIM_SPEC,
} from '../data/chirpsConfig.ts';
import type {
  ChirpsAssetExposureRow,
  ChirpsCatchmentCell,
  ChirpsCatchmentRainfallStatus,
  ChirpsDailyPoint,
  ChirpsMonthlyPoint,
  ChirpsRainfallAnalyticsPayload,
  GeoJsonPolygonGeometry,
  TwinAsset,
} from '../types/gcdtp.ts';

const CHIRPS_DISCOVERY_CACHE_MS = 15 * 60 * 1000;
const CHIRPS_DATA_CACHE_MS = 30 * 60 * 1000;
const BOTSWANA_BBOX: [number, number, number, number] = [19.5, -27.5, 29.8, -17.5];
const BASELINE_YEARS = [2019, 2020, 2021, 2022, 2023, 2024];

export interface DiscoveredChirpsItem {
  id: string;
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly';
  filename: string;
  url: string;
  observationDate: string; // YYYY-MM-DD or YYYY-MM
}

interface ParsedBotswanaTile {
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  tieLon: number;
  tieLat: number;
  tileW: number;
  tileH: number;
  tileColOrigin: number;
  tileRowOrigin: number;
  floats: Float32Array;
}

const discoveryCache = new Map<string, { items: DiscoveredChirpsItem[]; expiresAt: number }>();
const tileCache = new Map<string, { tile: ParsedBotswanaTile; expiresAt: number }>();
const catchmentCache = new Map<
  string,
  { payload: ChirpsCatchmentRainfallStatus; expiresAt: number }
>();
const analyticsCache = new Map<
  string,
  { payload: ChirpsRainfallAnalyticsPayload; expiresAt: number }
>();
let inFlightCatchment: Promise<ChirpsCatchmentRainfallStatus> | null = null;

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
          'User-Agent': 'GCDTP-SpatialIntelligence/2.0 (Botswana Climate Twin)',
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

export async function discoverRecentChirpsItems(
  collection: 'rainfall_chirps_daily' | 'rainfall_chirps_monthly',
  limit = 14
): Promise<DiscoveredChirpsItem[]> {
  const cacheKey = `${collection}:${limit}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const res = await fetchWithRetry(
    CHIRPS_PRELIM_BASE_URL,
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
    });
  }

  if (items.length === 0) {
    throw new Error(`No ${collection} items returned by DE Africa STAC.`);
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

async function fetchBotswanaCogTile(url: string): Promise<ParsedBotswanaTile> {
  const cached = tileCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.tile;
  }

  // Read first 4 KB containing TIFF header, IFD, tiepoints, and tile offsets
  let hdrBuf = await fetchRangeBuffer(url, 0, 4095);
  if (hdrBuf[0] !== 0x49 || hdrBuf[1] !== 0x49 || hdrBuf.readUInt16LE(2) !== 42) {
    throw new Error('Unsupported CHIRPS TIFF header (expected little-endian classic TIFF).');
  }

  const ifdOffset = hdrBuf.readUInt32LE(4);
  if (ifdOffset <= 8) {
    throw new Error('Invalid CHIRPS TIFF IFD offset.');
  }
  if (ifdOffset + 512 > hdrBuf.length) {
    hdrBuf = await fetchRangeBuffer(url, 0, ifdOffset + 2047);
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

  if (
    width <= 0 ||
    height <= 0 ||
    bitsPerSample !== 32 ||
    compression !== 8 ||
    sampleFormat !== 3 ||
    predictor !== 1 ||
    tileW <= 0 ||
    tileH <= 0 ||
    !tileOffsetsTag ||
    !tileCountsTag ||
    !pixelScaleTag ||
    !tiepointTag
  ) {
    throw new Error(
      `Unsupported CHIRPS COG layout (w=${width}, h=${height}, comp=${compression}, tile=${tileW}x${tileH}).`
    );
  }

  const maxNeededHeaderOffset = Math.max(
    pixelScaleTag.val + 24,
    tiepointTag.val + 48,
    tileOffsetsTag.val + tileOffsetsTag.cnt * 4,
    tileCountsTag.val + tileCountsTag.cnt * 4
  );
  if (maxNeededHeaderOffset > hdrBuf.length) {
    hdrBuf = await fetchRangeBuffer(url, 0, maxNeededHeaderOffset + 255);
  }

  const scaleX = hdrBuf.readDoubleLE(pixelScaleTag.val);
  const scaleY = hdrBuf.readDoubleLE(pixelScaleTag.val + 8);
  const tieLon = hdrBuf.readDoubleLE(tiepointTag.val + 24);
  const tieLat = hdrBuf.readDoubleLE(tiepointTag.val + 32);

  // Locate single 512x512 COG tile covering Botswana ([19.5..29.8 E, -27.5..-17.5 S])
  const centerLon = (BOTSWANA_BBOX[0] + BOTSWANA_BBOX[2]) / 2;
  const centerLat = (BOTSWANA_BBOX[1] + BOTSWANA_BBOX[3]) / 2;
  const centerCol = Math.floor((centerLon - tieLon) / scaleX);
  const centerRow = Math.floor((tieLat - centerLat) / scaleY);
  const tileCol = Math.floor(centerCol / tileW);
  const tileRow = Math.floor(centerRow / tileH);
  const tilesAcross = Math.ceil(width / tileW);
  const tileIdx = tileRow * tilesAcross + tileCol;

  const tileByteOffset = hdrBuf.readUInt32LE(tileOffsetsTag.val + tileIdx * 4);
  const tileByteLen = hdrBuf.readUInt32LE(tileCountsTag.val + tileIdx * 4);
  const compressedTile = await fetchRangeBuffer(
    url,
    tileByteOffset,
    tileByteOffset + tileByteLen - 1
  );
  const rawTile = inflateSync(compressedTile);

  const floatCount = Math.floor(rawTile.length / 4);
  const floats = new Float32Array(floatCount);
  for (let i = 0; i < floatCount; i++) {
    floats[i] = rawTile.readFloatLE(i * 4);
  }

  const parsed: ParsedBotswanaTile = {
    width,
    height,
    scaleX,
    scaleY,
    tieLon,
    tieLat,
    tileW,
    tileH,
    tileColOrigin: tileCol * tileW,
    tileRowOrigin: tileRow * tileH,
    floats,
  };

  if (tileCache.size >= 120) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
  }
  tileCache.set(url, {
    tile: parsed,
    expiresAt: Date.now() + CHIRPS_DATA_CACHE_MS,
  });

  return parsed;
}

function sampleTileAtLonLat(tile: ParsedBotswanaTile, lon: number, lat: number): number | null {
  const row = Math.floor((tile.tieLat - lat) / tile.scaleY);
  const col = Math.floor((lon - tile.tieLon) / tile.scaleX);
  const localRow = row - tile.tileRowOrigin;
  const localCol = col - tile.tileColOrigin;
  if (localRow < 0 || localRow >= tile.tileH || localCol < 0 || localCol >= tile.tileW) {
    return null;
  }
  const val = tile.floats[localRow * tile.tileW + localCol];
  if (!Number.isFinite(val) || val < 0 || val > 5000) return null;
  return Number(val.toFixed(2));
}

function computeBotswanaStatsAndGrid(
  tile: ParsedBotswanaTile,
  stepCells = 5 // 5 * 0.05° = 0.25° regional display grid
): {
  meanMm: number;
  maxMm: number;
  minMm: number;
  validCells: number;
  wetCells: number;
  cells: ChirpsCatchmentCell[];
} {
  const [west, south, east, north] = BOTSWANA_BBOX;
  const rowStart = Math.max(tile.tileRowOrigin, Math.floor((tile.tieLat - north) / tile.scaleY));
  const rowEnd = Math.min(
    tile.tileRowOrigin + tile.tileH - 1,
    Math.floor((tile.tieLat - south) / tile.scaleY)
  );
  const colStart = Math.max(tile.tileColOrigin, Math.floor((west - tile.tieLon) / tile.scaleX));
  const colEnd = Math.min(
    tile.tileColOrigin + tile.tileW - 1,
    Math.floor((east - tile.tieLon) / tile.scaleX)
  );

  let sum = 0;
  let validCells = 0;
  let wetCells = 0;
  let maxMm = -Infinity;
  let minMm = Infinity;
  const cells: ChirpsCatchmentCell[] = [];

  for (let r = rowStart; r <= rowEnd; r += stepCells) {
    for (let c = colStart; c <= colEnd; c += stepCells) {
      let blockSum = 0;
      let blockCnt = 0;
      let blockMax = 0;
      for (let dr = 0; dr < stepCells && r + dr <= rowEnd; dr++) {
        for (let dc = 0; dc < stepCells && c + dc <= colEnd; dc++) {
          const lr = r + dr - tile.tileRowOrigin;
          const lc = c + dc - tile.tileColOrigin;
          const v = tile.floats[lr * tile.tileW + lc];
          if (Number.isFinite(v) && v >= 0 && v <= 5000) {
            blockSum += v;
            blockCnt++;
            blockMax = Math.max(blockMax, v);
            sum += v;
            validCells++;
            if (v >= 0.1) wetCells++;
            maxMm = Math.max(maxMm, v);
            minMm = Math.min(minMm, v);
          }
        }
      }
      if (blockCnt > 0) {
        const blockMean = Number((blockSum / blockCnt).toFixed(2));
        const cellNorth = Number((tile.tieLat - r * tile.scaleY).toFixed(4));
        const cellSouth = Number((tile.tieLat - (r + stepCells) * tile.scaleY).toFixed(4));
        const cellWest = Number((tile.tieLon + c * tile.scaleX).toFixed(4));
        const cellEast = Number((tile.tieLon + (c + stepCells) * tile.scaleX).toFixed(4));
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
    meanMm: validCells > 0 ? Number((sum / validCells).toFixed(2)) : 0,
    maxMm: validCells > 0 ? Number(maxMm.toFixed(2)) : 0,
    minMm: validCells > 0 ? Number(minMm.toFixed(2)) : 0,
    validCells,
    wetCells,
    cells,
  };
}

function extractCatchmentCells(
  tile: ParsedBotswanaTile,
  geometry: GeoJsonPolygonGeometry,
  bbox: [number, number, number, number]
): {
  meanMm: number;
  maxMm: number;
  minMm: number;
  validCells: number;
  polygonCellsTotal: number;
  wetCells: number;
  gridBounds: [number, number, number, number];
  cells: ChirpsCatchmentCell[];
} {
  const [west, south, east, north] = bbox;
  const rowStart = Math.max(tile.tileRowOrigin, Math.floor((tile.tieLat - north) / tile.scaleY));
  const rowEnd = Math.min(
    tile.tileRowOrigin + tile.tileH - 1,
    Math.floor((tile.tieLat - south) / tile.scaleY)
  );
  const colStart = Math.max(tile.tileColOrigin, Math.floor((west - tile.tieLon) / tile.scaleX));
  const colEnd = Math.min(
    tile.tileColOrigin + tile.tileW - 1,
    Math.floor((east - tile.tieLon) / tile.scaleX)
  );

  const cells: ChirpsCatchmentCell[] = [];
  let sumMm = 0;
  let maxMm = -Infinity;
  let minMm = Infinity;
  let validCells = 0;
  let polygonCellsTotal = 0;
  let wetCells = 0;
  let gridWest = Infinity;
  let gridSouth = Infinity;
  let gridEast = -Infinity;
  let gridNorth = -Infinity;

  for (let row = rowStart; row <= rowEnd; row++) {
    const cellNorth = Number((tile.tieLat - row * tile.scaleY).toFixed(5));
    const cellSouth = Number((tile.tieLat - (row + 1) * tile.scaleY).toFixed(5));
    const latCenter = (cellNorth + cellSouth) / 2;
    const localRow = row - tile.tileRowOrigin;

    for (let col = colStart; col <= colEnd; col++) {
      const cellWest = Number((tile.tieLon + col * tile.scaleX).toFixed(5));
      const cellEast = Number((tile.tieLon + (col + 1) * tile.scaleX).toFixed(5));
      const lonCenter = (cellWest + cellEast) / 2;

      if (!pointInPolygonGeometry(lonCenter, latCenter, geometry)) continue;

      polygonCellsTotal++;
      const localCol = col - tile.tileColOrigin;
      const valueMm = tile.floats[localRow * tile.tileW + localCol];
      if (!Number.isFinite(valueMm) || valueMm < 0 || valueMm > 5000) continue;

      const roundedMm = Number(valueMm.toFixed(2));
      validCells++;
      if (roundedMm >= 0.1) wetCells++;
      sumMm += roundedMm;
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
    meanMm: validCells > 0 ? Number((sumMm / validCells).toFixed(2)) : 0,
    maxMm: validCells > 0 ? Number(maxMm.toFixed(2)) : 0,
    minMm: validCells > 0 ? Number(minMm.toFixed(2)) : 0,
    validCells,
    polygonCellsTotal,
    wetCells,
    gridBounds: [gridWest, gridSouth, gridEast, gridNorth],
    cells,
  };
}

export async function getNotwaneChirpsPrelimRainfall(): Promise<ChirpsCatchmentRainfallStatus> {
  const catchmentAoi = AOI_REGISTRY.find((a) => a.id === 'hydrosheds-notwane-catchment');
  const retrievedAt = new Date().toISOString();

  if (!catchmentAoi || !catchmentAoi.geometry || !catchmentAoi.bbox) {
    return {
      status: 'unavailable',
      productName: CHIRPS_PRELIM_SPEC.productName,
      label: 'Unavailable',
      units: CHIRPS_PRELIM_SPEC.units,
      aoiId: 'hydrosheds-notwane-catchment',
      aoiName: 'Notwane Upstream Catchment (HydroBASINS L7)',
      source: CHIRPS_PRELIM_SPEC.source,
      attribution: CHIRPS_PRELIM_SPEC.attribution,
      sourceUrl: CHIRPS_PRELIM_BASE_URL,
      retrievedAt,
      cached: false,
      resolution: CHIRPS_PRELIM_SPEC.resolution,
      temporalCoverage: CHIRPS_PRELIM_SPEC.temporalCoverage,
      aggregationMethod: 'HydroBASINS catchment geometry missing from AOI registry.',
      methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
      reason: 'Notwane catchment geometry is not configured in AOI registry.',
    };
  }

  if (inFlightCatchment) {
    return inFlightCatchment;
  }

  inFlightCatchment = (async () => {
    try {
      const [latest] = await discoverRecentChirpsItems('rainfall_chirps_daily', 1);
      const cached = catchmentCache.get(latest.filename);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          ...cached.payload,
          cached: true,
        };
      }

      const tile = await fetchBotswanaCogTile(latest.url);
      const catchmentStats = extractCatchmentCells(
        tile,
        catchmentAoi.geometry!,
        catchmentAoi.bbox!
      );

      if (catchmentStats.validCells === 0) {
        throw new Error(
          `No valid CHIRPS raster cells found inside ${catchmentAoi.name} polygon for ${latest.observationDate}.`
        );
      }

      const regional = computeBotswanaStatsAndGrid(tile, 5);
      const obsMs = Date.parse(`${latest.observationDate}T00:00:00Z`);
      const ageDays = Math.max(0, Number(((Date.now() - obsMs) / 86400000).toFixed(1)));
      const isStale = ageDays > CHIRPS_PRELIM_SPEC.staleAgeDays;

      const fresh: ChirpsCatchmentRainfallStatus = {
        status: isStale ? 'stale' : 'ok',
        productName: CHIRPS_PRELIM_SPEC.productName,
        label: isStale ? 'Archive (Lag > 45d)' : 'CHIRPS Live Archive',
        units: CHIRPS_PRELIM_SPEC.units,
        aoiId: 'hydrosheds-notwane-catchment',
        aoiName: catchmentAoi.name,
        source: CHIRPS_PRELIM_SPEC.source,
        attribution: CHIRPS_PRELIM_SPEC.attribution,
        sourceUrl: latest.url,
        filename: latest.filename,
        observationDate: latest.observationDate,
        ageDays,
        retrievedAt: new Date().toISOString(),
        cached: false,
        resolution: CHIRPS_PRELIM_SPEC.resolution,
        temporalCoverage: CHIRPS_PRELIM_SPEC.temporalCoverage,
        aggregationMethod: `Exact point-in-polygon selection over ${catchmentStats.validCells} native 0.05° cells in Notwane Catchment plus ${regional.cells.length} 0.25° Botswana regional grid blocks.`,
        methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
        reason: isStale
          ? `Latest published CHIRPS daily file (${latest.observationDate}) is ${ageDays} days old (> ${CHIRPS_PRELIM_SPEC.staleAgeDays}d threshold).`
          : `Loaded official UCSB CHIRPS daily rainfall for ${latest.observationDate} (${ageDays}d lag) via DE Africa Open Data S3 mirror.`,
        summary: {
          meanMm: catchmentStats.meanMm,
          maxMm: catchmentStats.maxMm,
          minMm: catchmentStats.minMm,
          validCells: catchmentStats.validCells,
          polygonCellsTotal: catchmentStats.polygonCellsTotal,
          wetCells: catchmentStats.wetCells,
        },
        gridBounds: catchmentStats.gridBounds,
        cells: catchmentStats.cells,
        regionalSummary: {
          meanMm: regional.meanMm,
          maxMm: regional.maxMm,
          minMm: regional.minMm,
          validCells: regional.validCells,
          wetCells: regional.wetCells,
          resolutionLabel: '0.25° regional display blocks (from 0.05° native)',
        },
        regionalCells: regional.cells,
      };

      if (catchmentCache.size >= 8) {
        const oldest = catchmentCache.keys().next().value;
        if (oldest) catchmentCache.delete(oldest);
      }
      catchmentCache.set(latest.filename, {
        payload: fresh,
        expiresAt: Date.now() + CHIRPS_DATA_CACHE_MS,
      });

      return fresh;
    } catch (err) {
      return {
        status: 'unavailable',
        productName: CHIRPS_PRELIM_SPEC.productName,
        label: 'Unavailable',
        units: CHIRPS_PRELIM_SPEC.units,
        aoiId: 'hydrosheds-notwane-catchment',
        aoiName: catchmentAoi.name,
        source: CHIRPS_PRELIM_SPEC.source,
        attribution: CHIRPS_PRELIM_SPEC.attribution,
        sourceUrl: CHIRPS_PRELIM_BASE_URL,
        retrievedAt: new Date().toISOString(),
        cached: false,
        resolution: CHIRPS_PRELIM_SPEC.resolution,
        temporalCoverage: CHIRPS_PRELIM_SPEC.temporalCoverage,
        aggregationMethod:
          'Polygon aggregation aborted because official CHIRPS endpoint could not be read reliably.',
        methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
        reason:
          err instanceof Error
            ? `CHIRPS rainfall feed unavailable: ${err.message}`
            : 'CHIRPS rainfall feed unavailable.',
      } satisfies ChirpsCatchmentRainfallStatus;
    } finally {
      inFlightCatchment = null;
    }
  })();

  return inFlightCatchment;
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
    forceRefresh?: boolean;
  }
): Promise<ChirpsRainfallAnalyticsPayload> {
  const targetAsset =
    assets.find((a) => a.id === options?.assetId) ??
    assets.find((a) => a.id === 'WAT-002') ??
    assets[0];
  const assetId = targetAsset?.id ?? 'WAT-002';
  const assetName = targetAsset?.name ?? 'Gaborone Dam';
  const daysLimit = Math.min(30, Math.max(7, options?.days ?? 14));
  const monthsLimit = Math.min(12, Math.max(6, options?.months ?? 12));
  const cacheKey = `${assetId}:${daysLimit}:${monthsLimit}`;

  if (!options?.forceRefresh) {
    const cached = analyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.payload, cached: true };
    }
  }

  try {
    const [dailyDesc, monthlyDesc] = await Promise.all([
      discoverRecentChirpsItems('rainfall_chirps_daily', daysLimit),
      discoverRecentChirpsItems('rainfall_chirps_monthly', monthsLimit),
    ]);

    const dailyItems = [...dailyDesc].reverse(); // chronological
    const monthlyItems = [...monthlyDesc].reverse();

    const [dailyTiles, monthlyTiles] = await Promise.all([
      runWithPool(dailyItems, 6, async (item) => ({
        item,
        tile: await fetchBotswanaCogTile(item.url),
      })),
      runWithPool(monthlyItems, 6, async (item) => ({
        item,
        tile: await fetchBotswanaCogTile(item.url),
      })),
    ]);

    // Fetch multi-year climatology baseline tiles for each calendar month represented
    const uniqueCalendarMonths = Array.from(
      new Set(monthlyItems.map((m) => m.observationDate.slice(5, 7)))
    );
    const baselineUrls: Array<{ mm: string; year: number; url: string }> = [];
    for (const mm of uniqueCalendarMonths) {
      for (const yr of BASELINE_YEARS) {
        baselineUrls.push({
          mm,
          year: yr,
          url: `${CHIRPS_DEA_S3_HTTPS_BASE}rainfall_chirps_monthly/chirps-v2.0_${yr}.${mm}.tif`,
        });
      }
    }

    const baselineByMonth = new Map<string, ParsedBotswanaTile[]>();
    const baselineSettled = await runWithPool(baselineUrls, 8, async (entry) => {
      try {
        const tile = await fetchBotswanaCogTile(entry.url);
        return { mm: entry.mm, tile };
      } catch {
        return null;
      }
    });
    for (const row of baselineSettled) {
      if (!row) continue;
      const list = baselineByMonth.get(row.mm) ?? [];
      list.push(row.tile);
      baselineByMonth.set(row.mm, list);
    }

    // Build Daily Series & Cumulative Accumulation
    let cumAsset = 0;
    let cumBotswana = 0;
    let latestRegionalCells: ChirpsCatchmentCell[] = [];
    let botswanaPeakMm = 0;

    const dailySeries: ChirpsDailyPoint[] = dailyTiles.map(({ item, tile }, idx) => {
      const reg = computeBotswanaStatsAndGrid(tile, 5);
      if (idx === dailyTiles.length - 1) {
        latestRegionalCells = reg.cells;
      }
      botswanaPeakMm = Math.max(botswanaPeakMm, reg.maxMm);
      const assetMm = targetAsset
        ? sampleTileAtLonLat(tile, targetAsset.lon, targetAsset.lat)
        : null;
      if (assetMm !== null) cumAsset += assetMm;
      cumBotswana += reg.meanMm;
      return {
        date: item.observationDate,
        assetMm,
        botswanaMeanMm: reg.meanMm,
        botswanaMaxMm: reg.maxMm,
        cumulativeAssetMm: Number(cumAsset.toFixed(2)),
        cumulativeBotswanaMm: Number(cumBotswana.toFixed(2)),
      };
    });

    // Build Monthly Series & Anomaly vs Multi-Year CHIRPS Climatology
    let asset12MoTotal = 0;
    let botswana12MoTotal = 0;
    let baseline12MoTotal = 0;
    let baselineValidCount = 0;

    const monthlySeries: ChirpsMonthlyPoint[] = monthlyTiles.map(({ item, tile }) => {
      const reg = computeBotswanaStatsAndGrid(tile, 5);
      const assetMm = targetAsset
        ? sampleTileAtLonLat(tile, targetAsset.lon, targetAsset.lat)
        : null;
      if (assetMm !== null) asset12MoTotal += assetMm;
      botswana12MoTotal += reg.meanMm;

      const calMm = item.observationDate.slice(5, 7);
      const baseTiles = baselineByMonth.get(calMm) ?? [];
      let baselineAssetMm: number | null = null;
      let baselineBotswanaMm: number | null = null;

      if (baseTiles.length >= 3) {
        const assetSamples = targetAsset
          ? baseTiles
              .map((bt) => sampleTileAtLonLat(bt, targetAsset.lon, targetAsset.lat))
              .filter((v): v is number => v !== null)
          : [];
        if (assetSamples.length > 0) {
          baselineAssetMm = Number(
            (assetSamples.reduce((s, v) => s + v, 0) / assetSamples.length).toFixed(2)
          );
        }
        const bwaMeans = baseTiles.map((bt) => computeBotswanaStatsAndGrid(bt, 8).meanMm);
        baselineBotswanaMm = Number(
          (bwaMeans.reduce((s, v) => s + v, 0) / bwaMeans.length).toFixed(2)
        );
        baseline12MoTotal += baselineAssetMm ?? baselineBotswanaMm;
        baselineValidCount++;
      }

      const refCurrent = assetMm ?? reg.meanMm;
      const refBase = baselineAssetMm ?? baselineBotswanaMm;
      const anomalyMm =
        refBase !== null ? Number((refCurrent - refBase).toFixed(2)) : null;
      const anomalyPct =
        refBase !== null && refBase > 1
          ? Number((((refCurrent - refBase) / refBase) * 100).toFixed(1))
          : null;

      return {
        month: item.observationDate,
        assetMm,
        botswanaMeanMm: reg.meanMm,
        baselineAssetMm,
        baselineBotswanaMm,
        anomalyMm,
        anomalyPct,
      };
    });

    // Asset-specific precipitation exposure across all portfolio assets
    const latestDailyTile = dailyTiles[dailyTiles.length - 1]?.tile;
    const latestMonthlyTile = monthlyTiles[monthlyTiles.length - 1]?.tile;
    const assetExposure: ChirpsAssetExposureRow[] = assets.map((a) => {
      const latestDailyMm = latestDailyTile
        ? sampleTileAtLonLat(latestDailyTile, a.lon, a.lat)
        : null;
      const accumDaily = dailyTiles.reduce((sum, dt) => {
        const v = sampleTileAtLonLat(dt.tile, a.lon, a.lat);
        return sum + (v ?? 0);
      }, 0);
      const latestMonthMm = latestMonthlyTile
        ? sampleTileAtLonLat(latestMonthlyTile, a.lon, a.lat)
        : null;
      const annualTotal = monthlyTiles.reduce((sum, mt) => {
        const v = sampleTileAtLonLat(mt.tile, a.lon, a.lat);
        return sum + (v ?? 0);
      }, 0);

      let baselineSum = 0;
      let baselineMonths = 0;
      for (const { item } of monthlyTiles) {
        const baseTiles = baselineByMonth.get(item.observationDate.slice(5, 7)) ?? [];
        const samples = baseTiles
          .map((bt) => sampleTileAtLonLat(bt, a.lon, a.lat))
          .filter((v): v is number => v !== null);
        if (samples.length >= 3) {
          baselineSum += samples.reduce((s, v) => s + v, 0) / samples.length;
          baselineMonths++;
        }
      }
      const baselineAnnualMm =
        baselineMonths >= Math.max(3, Math.floor(monthlyTiles.length / 2))
          ? Number(baselineSum.toFixed(1))
          : null;
      const anomalyPct =
        baselineAnnualMm && baselineAnnualMm > 5
          ? Number((((annualTotal - baselineAnnualMm) / baselineAnnualMm) * 100).toFixed(1))
          : null;

      return {
        assetId: a.id,
        assetName: a.name,
        sector: a.sector,
        lat: a.lat,
        lon: a.lon,
        latestDailyMm,
        accumulationDailyMm: Number(accumDaily.toFixed(1)),
        latestMonthMm,
        annualTotalMm: Number(annualTotal.toFixed(1)),
        baselineAnnualMm,
        anomalyPct,
      };
    });

    const latestDailyDate = dailyItems[dailyItems.length - 1]?.observationDate ?? null;
    const latestMonth = monthlyItems[monthlyItems.length - 1]?.observationDate ?? null;
    const obsMs = latestDailyDate ? Date.parse(`${latestDailyDate}T00:00:00Z`) : Date.now();
    const ageDays = Math.max(0, (Date.now() - obsMs) / 86400000);
    const status = ageDays > CHIRPS_PRELIM_SPEC.staleAgeDays ? 'stale' : 'ok';

    const totalAnomalyMm =
      baselineValidCount >= Math.max(3, Math.floor(monthlyTiles.length / 2))
        ? Number((asset12MoTotal - baseline12MoTotal).toFixed(1))
        : null;
    const totalAnomalyPct =
      totalAnomalyMm !== null && baseline12MoTotal > 5
        ? Number(((totalAnomalyMm / baseline12MoTotal) * 100).toFixed(1))
        : null;

    const payload: ChirpsRainfallAnalyticsPayload = {
      status,
      productName: CHIRPS_PRELIM_SPEC.productName,
      source: CHIRPS_PRELIM_SPEC.source,
      attribution: CHIRPS_PRELIM_SPEC.attribution,
      endpointUrl: CHIRPS_PRELIM_BASE_URL,
      resolution: CHIRPS_PRELIM_SPEC.resolution,
      temporalCoverage: CHIRPS_PRELIM_SPEC.temporalCoverage,
      latestDailyDate,
      latestMonth,
      retrievedAt: new Date().toISOString(),
      cached: false,
      assetId,
      assetName,
      baselineYearsLabel:
        baselineValidCount > 0 ? `${BASELINE_YEARS[0]}–${BASELINE_YEARS[BASELINE_YEARS.length - 1]} CHIRPS monthly climatology` : null,
      methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
      limitationNote:
        'CHIRPS v2.0 regional mirror publishes verified daily and monthly pentad-adjusted files with an ~4–6 week operational verification lag. Pixel values represent 0.05° grid-cell estimates (~30 km²), not point rain-gauge totals.',
      error: null,
      dailySummary: {
        daysCount: dailySeries.length,
        assetTotalMm: Number(cumAsset.toFixed(1)),
        assetLatestMm: dailySeries[dailySeries.length - 1]?.assetMm ?? null,
        botswanaMeanTotalMm: Number(cumBotswana.toFixed(1)),
        botswanaLatestMeanMm: dailySeries[dailySeries.length - 1]?.botswanaMeanMm ?? null,
        botswanaPeakMm: Number(botswanaPeakMm.toFixed(1)),
      },
      monthlySummary: {
        monthsCount: monthlySeries.length,
        asset12MoTotalMm: Number(asset12MoTotal.toFixed(1)),
        botswana12MoMeanMm: Number(botswana12MoTotal.toFixed(1)),
        baseline12MoMeanMm: baselineValidCount > 0 ? Number(baseline12MoTotal.toFixed(1)) : null,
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
      productName: CHIRPS_PRELIM_SPEC.productName,
      source: CHIRPS_PRELIM_SPEC.source,
      attribution: CHIRPS_PRELIM_SPEC.attribution,
      endpointUrl: CHIRPS_PRELIM_BASE_URL,
      resolution: CHIRPS_PRELIM_SPEC.resolution,
      temporalCoverage: CHIRPS_PRELIM_SPEC.temporalCoverage,
      latestDailyDate: null,
      latestMonth: null,
      retrievedAt: new Date().toISOString(),
      cached: false,
      assetId,
      assetName,
      baselineYearsLabel: null,
      methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
      limitationNote: 'Official CHIRPS distribution endpoint unavailable.',
      error: err instanceof Error ? err.message : 'CHIRPS rainfall analytics failed.',
      dailySummary: {
        daysCount: 0,
        assetTotalMm: null,
        assetLatestMm: null,
        botswanaMeanTotalMm: null,
        botswanaLatestMeanMm: null,
        botswanaPeakMm: null,
      },
      monthlySummary: {
        monthsCount: 0,
        asset12MoTotalMm: null,
        botswana12MoMeanMm: null,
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
