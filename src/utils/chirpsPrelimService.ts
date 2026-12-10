import { AOI_REGISTRY } from '../data/aoiRegistry.ts';
import { CHIRPS_PRELIM_BASE_URL, CHIRPS_PRELIM_SPEC } from '../data/chirpsConfig.ts';
import type {
  ChirpsCatchmentCell,
  ChirpsCatchmentRainfallStatus,
  GeoJsonPolygonGeometry,
} from '../types/gcdtp.ts';

const CHIRPS_DISCOVERY_CACHE_MS = 15 * 60 * 1000;
const CHIRPS_DATA_CACHE_MS = 30 * 60 * 1000;

interface DiscoveredChirpsFile {
  filename: string;
  url: string;
  observationDate: string;
}

let cachedDiscovery: { item: DiscoveredChirpsFile; expiresAt: number } | null = null;
const chirpsDataCache = new Map<
  string,
  { payload: ChirpsCatchmentRainfallStatus; expiresAt: number }
>();
let inFlightChirps: Promise<ChirpsCatchmentRainfallStatus> | null = null;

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

function decodeTiffLzw(src: Uint8Array, expectedBytes: number): Buffer {
  let bitPos = 0;
  const readBits = (n: number): number => {
    let val = 0;
    for (let i = 0; i < n; i++) {
      const byteIdx = bitPos >> 3;
      if (byteIdx >= src.length) return 257;
      val = (val << 1) | ((src[byteIdx] >> (7 - (bitPos & 7))) & 1);
      bitPos++;
    }
    return val;
  };

  const out = Buffer.allocUnsafe(expectedBytes);
  let outPos = 0;
  let codeSize = 9;
  let table: Uint8Array[] = [];

  const resetTable = () => {
    table = new Array(258);
    for (let i = 0; i < 256; i++) {
      table[i] = Uint8Array.of(i);
    }
    codeSize = 9;
  };

  resetTable();
  let prev: Uint8Array | null = null;

  while (outPos < expectedBytes) {
    const code = readBits(codeSize);
    if (code === 257) break;
    if (code === 256) {
      resetTable();
      prev = null;
      continue;
    }

    let entry: Uint8Array;
    if (code < table.length && table[code]) {
      entry = table[code];
      if (prev) {
        const next = new Uint8Array(prev.length + 1);
        next.set(prev);
        next[prev.length] = entry[0];
        table.push(next);
      }
    } else if (code === table.length && prev) {
      entry = new Uint8Array(prev.length + 1);
      entry.set(prev);
      entry[prev.length] = prev[0];
      table.push(entry);
    } else {
      throw new Error(`Unexpected TIFF LZW code ${code} (table size ${table.length}).`);
    }

    const copyLen = Math.min(entry.length, expectedBytes - outPos);
    out.set(entry.subarray(0, copyLen), outPos);
    outPos += entry.length;
    prev = entry;

    if (table.length === 511) codeSize = 10;
    else if (table.length === 1023) codeSize = 11;
    else if (table.length === 2047) codeSize = 12;
  }

  return out;
}

async function fetchRangeBuffer(url: string, start: number, end: number): Promise<Buffer> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: { Range: `bytes=${start}-${end}` },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (res.status !== 206 && res.status !== 200) {
      throw new Error(`HTTP ${res.status} reading CHIRPS GeoTIFF byte range.`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (res.status === 200 && buf.length > end - start + 1) {
      return buf.subarray(start, end + 1);
    }
    return buf;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

export async function discoverLatestChirpsPrelimFile(): Promise<DiscoveredChirpsFile> {
  if (cachedDiscovery && cachedDiscovery.expiresAt > Date.now()) {
    return cachedDiscovery.item;
  }

  const rootRes = await fetch(CHIRPS_PRELIM_BASE_URL, {
    signal: AbortSignal.timeout(10000),
  });
  if (!rootRes.ok) {
    throw new Error(`UCSB CHC CHIRPS v3 directory returned HTTP ${rootRes.status}.`);
  }
  const rootHtml = await rootRes.text();
  const years = [...rootHtml.matchAll(/href="(20\d{2})\/"/g)]
    .map((m) => m[1])
    .sort((a, b) => Number(b) - Number(a));

  if (years.length === 0) {
    throw new Error('No year directories found in UCSB CHC CHIRPS v3 prelim/sat index.');
  }

  for (const year of years.slice(0, 2)) {
    const yearUrl = `${CHIRPS_PRELIM_BASE_URL}${year}/`;
    const yearRes = await fetch(yearUrl, { signal: AbortSignal.timeout(10000) });
    if (!yearRes.ok) continue;
    const yearHtml = await yearRes.text();
    const matches = [
      ...yearHtml.matchAll(/href="(chirps-v3\.0\.prelim\.(\d{4})\.(\d{2})\.(\d{2})\.tif)"/g),
    ]
      .map((m) => ({
        filename: m[1],
        url: `${yearUrl}${m[1]}`,
        observationDate: `${m[2]}-${m[3]}-${m[4]}`,
      }))
      .sort((a, b) => a.observationDate.localeCompare(b.observationDate));

    if (matches.length > 0) {
      const latest = matches[matches.length - 1];
      cachedDiscovery = {
        item: latest,
        expiresAt: Date.now() + CHIRPS_DISCOVERY_CACHE_MS,
      };
      return latest;
    }
  }

  throw new Error('No chirps-v3.0.prelim.YYYY.MM.DD.tif files discovered in latest CHC folders.');
}

async function computeCatchmentChirpsFromGeoTiff(
  discovered: DiscoveredChirpsFile,
  catchmentGeometry: GeoJsonPolygonGeometry,
  catchmentBbox: [number, number, number, number],
  catchmentName: string
): Promise<ChirpsCatchmentRainfallStatus> {
  const retrievedAt = new Date().toISOString();
  const headRes = await fetch(discovered.url, {
    method: 'HEAD',
    signal: AbortSignal.timeout(10000),
  });
  if (!headRes.ok) {
    throw new Error(`CHIRPS file HEAD check returned HTTP ${headRes.status}.`);
  }
  const totalLen = Number(headRes.headers.get('content-length') || '0');
  if (!Number.isFinite(totalLen) || totalLen < 1024) {
    throw new Error('CHIRPS GeoTIFF Content-Length missing or invalid.');
  }

  const hdr = await fetchRangeBuffer(discovered.url, 0, 7);
  if (hdr[0] !== 0x49 || hdr[1] !== 0x49 || hdr.readUInt16LE(2) !== 42) {
    throw new Error('Unsupported CHIRPS TIFF header (expected little-endian classic TIFF).');
  }
  const ifdOffset = hdr.readUInt32LE(4);
  if (ifdOffset <= 8 || ifdOffset >= totalLen) {
    throw new Error('Invalid CHIRPS TIFF IFD offset.');
  }

  const tail = await fetchRangeBuffer(discovered.url, ifdOffset, totalLen - 1);
  const tagCount = tail.readUInt16LE(0);
  const tags: Record<number, { type: number; cnt: number; val: number }> = {};
  for (let i = 0; i < tagCount; i++) {
    const off = 2 + i * 12;
    tags[tail.readUInt16LE(off)] = {
      type: tail.readUInt16LE(off + 2),
      cnt: tail.readUInt32LE(off + 4),
      val: tail.readUInt32LE(off + 8),
    };
  }

  const width = tags[256]?.val ?? 0;
  const height = tags[257]?.val ?? 0;
  const bitsPerSample = tags[258]?.val ?? 0;
  const compression = tags[259]?.val ?? 0;
  const rowsPerStrip = tags[278]?.val ?? 0;
  const sampleFormat = tags[339]?.val ?? 1;
  const predictor = tags[317]?.val ?? 1;

  if (
    width <= 0 ||
    height <= 0 ||
    bitsPerSample !== 32 ||
    compression !== 5 ||
    rowsPerStrip !== 1 ||
    sampleFormat !== 3 ||
    predictor !== 1
  ) {
    throw new Error(
      `Unsupported CHIRPS GeoTIFF encoding (width=${width}, bits=${bitsPerSample}, comp=${compression}, rps=${rowsPerStrip}, fmt=${sampleFormat}, pred=${predictor}).`
    );
  }

  const pixelScaleTag = tags[33550];
  const tiepointTag = tags[33922];
  const stripOffsetsTag = tags[273];
  const stripCountsTag = tags[279];
  if (!pixelScaleTag || !tiepointTag || !stripOffsetsTag || !stripCountsTag) {
    throw new Error('CHIRPS GeoTIFF missing geospatial tiepoint, pixel scale, or strip tags.');
  }

  const scaleX = tail.readDoubleLE(pixelScaleTag.val - ifdOffset);
  const scaleY = tail.readDoubleLE(pixelScaleTag.val - ifdOffset + 8);
  const tieLon = tail.readDoubleLE(tiepointTag.val - ifdOffset + 24);
  const tieLat = tail.readDoubleLE(tiepointTag.val - ifdOffset + 32);

  const [west, south, east, north] = catchmentBbox;
  const rowStart = Math.max(0, Math.floor((tieLat - north) / scaleY));
  const rowEnd = Math.min(height - 1, Math.floor((tieLat - south) / scaleY));
  const colStart = Math.max(0, Math.floor((west - tieLon) / scaleX));
  const colEnd = Math.min(width - 1, Math.floor((east - tieLon) / scaleX));

  const stripOffsets: number[] = [];
  const stripCounts: number[] = [];
  for (let r = rowStart; r <= rowEnd; r++) {
    stripOffsets.push(tail.readUInt32LE(stripOffsetsTag.val - ifdOffset + r * 4));
    stripCounts.push(tail.readUInt32LE(stripCountsTag.val - ifdOffset + r * 4));
  }

  const rangeStart = stripOffsets[0];
  const rangeEnd = stripOffsets[stripOffsets.length - 1] + stripCounts[stripCounts.length - 1] - 1;
  const stripsBuf = await fetchRangeBuffer(discovered.url, rangeStart, rangeEnd);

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

  for (let rIdx = 0; rIdx < stripOffsets.length; rIdx++) {
    const row = rowStart + rIdx;
    const relOffset = stripOffsets[rIdx] - rangeStart;
    const rawRow = decodeTiffLzw(
      stripsBuf.subarray(relOffset, relOffset + stripCounts[rIdx]),
      width * 4
    );

    const cellNorth = Number((tieLat - row * scaleY).toFixed(5));
    const cellSouth = Number((tieLat - (row + 1) * scaleY).toFixed(5));
    const latCenter = (cellNorth + cellSouth) / 2;

    for (let col = colStart; col <= colEnd; col++) {
      const cellWest = Number((tieLon + col * scaleX).toFixed(5));
      const cellEast = Number((tieLon + (col + 1) * scaleX).toFixed(5));
      const lonCenter = (cellWest + cellEast) / 2;

      if (!pointInPolygonGeometry(lonCenter, latCenter, catchmentGeometry)) {
        continue;
      }

      polygonCellsTotal++;
      const valueMm = rawRow.readFloatLE(col * 4);
      if (!Number.isFinite(valueMm) || valueMm < 0 || valueMm > 2000) {
        continue;
      }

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

  if (validCells === 0) {
    throw new Error(
      `No valid CHIRPS v3 raster cells found inside ${catchmentName} polygon for ${discovered.observationDate}.`
    );
  }

  const obsMs = Date.parse(`${discovered.observationDate}T00:00:00Z`);
  const ageDays = Math.max(0, Number(((Date.now() - obsMs) / 86400000).toFixed(1)));
  const isStale = ageDays > CHIRPS_PRELIM_SPEC.staleAgeDays;

  const meanMm = Number((sumMm / validCells).toFixed(2));

  return {
    status: isStale ? 'stale' : 'ok',
    productName: CHIRPS_PRELIM_SPEC.productName,
    label: isStale ? 'Preliminary (Stale)' : 'Preliminary Satellite',
    units: CHIRPS_PRELIM_SPEC.units,
    aoiId: 'hydrosheds-notwane-catchment',
    aoiName: catchmentName,
    source: CHIRPS_PRELIM_SPEC.source,
    attribution: CHIRPS_PRELIM_SPEC.attribution,
    sourceUrl: discovered.url,
    filename: discovered.filename,
    observationDate: discovered.observationDate,
    ageDays,
    retrievedAt,
    cached: false,
    resolution: CHIRPS_PRELIM_SPEC.resolution,
    aggregationMethod: `Exact point-in-polygon selection over ${validCells} valid 0.05° cell centers inside HydroBASINS L7 catchment MultiPolygon (not bounding box).`,
    methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
    reason: isStale
      ? `Latest CHIRPS v3 preliminary satellite file (${discovered.observationDate}) is ${ageDays} days old (> ${CHIRPS_PRELIM_SPEC.staleAgeDays}d stale threshold).`
      : `Loaded CHIRPS v3 preliminary satellite daily rainfall for ${discovered.observationDate} (${ageDays}d old) clipped to ${catchmentName}.`,
    summary: {
      meanMm,
      maxMm: Number(maxMm.toFixed(2)),
      minMm: Number(minMm.toFixed(2)),
      validCells,
      polygonCellsTotal,
      wetCells,
    },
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
      aggregationMethod: 'HydroBASINS catchment geometry missing from AOI registry.',
      methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
      reason: 'Notwane catchment geometry is not configured in AOI registry.',
    };
  }

  if (inFlightChirps) {
    return inFlightChirps;
  }

  inFlightChirps = (async () => {
    try {
      const discovered = await discoverLatestChirpsPrelimFile();
      const cached = chirpsDataCache.get(discovered.filename);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          ...cached.payload,
          cached: true,
        };
      }

      const fresh = await computeCatchmentChirpsFromGeoTiff(
        discovered,
        catchmentAoi.geometry!,
        catchmentAoi.bbox!,
        catchmentAoi.name
      );

      if (chirpsDataCache.size >= 10) {
        const oldest = chirpsDataCache.keys().next().value;
        if (oldest) chirpsDataCache.delete(oldest);
      }
      chirpsDataCache.set(discovered.filename, {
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
        aggregationMethod: 'Polygon aggregation aborted because CHIRPS v3 source could not be read reliably.',
        methodologyNote: CHIRPS_PRELIM_SPEC.methodologyNote,
        reason:
          err instanceof Error
            ? `CHIRPS v3 preliminary feed unavailable: ${err.message}`
            : 'CHIRPS v3 preliminary feed unavailable.',
      } satisfies ChirpsCatchmentRainfallStatus;
    } finally {
      inFlightChirps = null;
    }
  })();

  return inFlightChirps;
}
