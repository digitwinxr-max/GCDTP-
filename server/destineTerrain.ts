import zlib from 'node:zlib';
import type {
  DestineTerrainAnalysisPayload,
  TerrainProfilePoint,
} from '../src/types/gcdtp.ts';
import {
  DESTINE_API_DOMAIN,
  buildDestineAuthHeader,
  decodeBloscZstdBlock,
  fetchWithTimeout,
  getDestineApiKey,
  recordDestineRequestSuccess,
} from './destineEdh.ts';
import { BOTSWANA_BBOX } from './destineRegistry.ts';

export const COPERNICUS_GLO90_URL = `${DESTINE_API_DOMAIN}/copernicus-dem/GLO-90-v1.zarr`;

const TERRAIN_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface Glo90CoordCache {
  lats: Float64Array;
  lons: Float64Array;
  yChunkLen: number;
  xChunkLen: number;
  fetchedAt: number;
}

let cachedGlo90Coords: Glo90CoordCache | null = null;
const cachedTerrainByKey = new Map<string, { expiresAt: number; payload: DestineTerrainAnalysisPayload }>();

export function clearTerrainCaches(): void {
  cachedGlo90Coords = null;
  cachedTerrainByKey.clear();
}

function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

function cardinalFromDeg(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

export interface PureTerrainDerivatives {
  slopeDegGrid: number[][];
  aspectDegGrid: number[][];
  hillshadeGrid: number[][];
  flowAccumGrid: number[][];
  stats: DestineTerrainAnalysisPayload['stats'];
}

/**
 * Pure TypeScript geospatial terrain processor (Horn 3x3 gradient for slope/aspect/hillshade +
 * D8 steepest-descent flow direction & topological accumulation).
 */
export function computeTerrainDerivatives(
  elevationGrid: number[][],
  cellSpacingXM: number,
  cellSpacingYM: number
): PureTerrainDerivatives {
  const rows = elevationGrid.length;
  const cols = elevationGrid[0]?.length ?? 0;
  const dx = Math.max(1, cellSpacingXM);
  const dy = Math.max(1, cellSpacingYM);

  const slopeDegGrid: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(0));
  const aspectDegGrid: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(0));
  const hillshadeGrid: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(180));
  const flowAccumGrid: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(1));

  // Standard ESRI hillshade solar geometry: Azimuth 315° (NW), Altitude 45°
  const zenithRad = deg2rad(90 - 45);
  const azimuthRad = deg2rad(((360 - 315 + 90) % 360));

  const slopesFlat: number[] = [];
  const aspectsSin: number[] = [];
  const aspectsCos: number[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const rUp = Math.max(0, r - 1);
      const rDn = Math.min(rows - 1, r + 1);
      const cLt = Math.max(0, c - 1);
      const cRt = Math.min(cols - 1, c + 1);

      // Horn's 3x3 kernel
      const a = elevationGrid[rUp][cLt];
      const b = elevationGrid[rUp][c];
      const cc = elevationGrid[rUp][cRt];
      const d = elevationGrid[r][cLt];
      const f = elevationGrid[r][cRt];
      const g = elevationGrid[rDn][cLt];
      const h = elevationGrid[rDn][c];
      const ii = elevationGrid[rDn][cRt];

      // Note: row 0 is North (higher lat), row+1 is South -> dz/dy positive northward
      const dzdx = (cc + 2 * f + ii - (a + 2 * d + g)) / (8 * dx);
      const dzdy = (a + 2 * b + cc - (g + 2 * h + ii)) / (8 * dy);

      const slopeRad = Math.atan(Math.hypot(dzdx, dzdy));
      const slopeDeg = (slopeRad * 180) / Math.PI;
      slopeDegGrid[r][c] = Number(slopeDeg.toFixed(2));
      slopesFlat.push(slopeDeg);

      let aspectDeg = 0;
      if (Math.hypot(dzdx, dzdy) > 1e-6) {
        // Aspect clockwise from North: down-slope vector (-dzdx, -dzdy)
        const rad = Math.atan2(-dzdx, -dzdy);
        aspectDeg = ((rad * 180) / Math.PI + 360) % 360;
        aspectsSin.push(Math.sin(deg2rad(aspectDeg)));
        aspectsCos.push(Math.cos(deg2rad(aspectDeg)));
      }
      aspectDegGrid[r][c] = Number(aspectDeg.toFixed(1));

      // Horn Hillshade formula
      const slopeAspectRad = Math.atan2(dzdy, -dzdx);
      const hs =
        255 *
        (Math.cos(zenithRad) * Math.cos(slopeRad) +
          Math.sin(zenithRad) * Math.sin(slopeRad) * Math.cos(azimuthRad - slopeAspectRad));
      hillshadeGrid[r][c] = Math.max(0, Math.min(255, Math.round(hs)));
    }
  }

  // D8 Flow Direction + topological accumulation sorted highest -> lowest elevation
  const neighborOffsets = [
    [-1, 0, dy],
    [-1, 1, Math.hypot(dx, dy)],
    [0, 1, dx],
    [1, 1, Math.hypot(dx, dy)],
    [1, 0, dy],
    [1, -1, Math.hypot(dx, dy)],
    [0, -1, dx],
    [-1, -1, Math.hypot(dx, dy)],
  ] as const;

  const downstream: Array<Array<[number, number] | null>> = Array.from({ length: rows }, () =>
    new Array(cols).fill(null)
  );
  const cellsSorted: Array<{ r: number; c: number; z: number }> = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = elevationGrid[r][c];
      cellsSorted.push({ r, c, z });
      let bestDrop = 0;
      let target: [number, number] | null = null;
      for (const [dr, dc, dist] of neighborOffsets) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const drop = (z - elevationGrid[nr][nc]) / dist;
        if (drop > bestDrop) {
          bestDrop = drop;
          target = [nr, nc];
        }
      }
      downstream[r][c] = target;
    }
  }

  cellsSorted.sort((a, b) => b.z - a.z);
  for (const cell of cellsSorted) {
    const tgt = downstream[cell.r][cell.c];
    if (tgt) {
      flowAccumGrid[tgt[0]][tgt[1]] += flowAccumGrid[cell.r][cell.c];
    }
  }

  const midR = Math.floor(rows / 2);
  const midC = Math.floor(cols / 2);
  const elevFlat = elevationGrid.flat();
  const accumFlat = flowAccumGrid.flat();

  const minElevationM = Number(Math.min(...elevFlat).toFixed(1));
  const maxElevationM = Number(Math.max(...elevFlat).toFixed(1));
  const meanElevationM = Number(
    (elevFlat.reduce((a, b) => a + b, 0) / Math.max(1, elevFlat.length)).toFixed(1)
  );
  const meanSlopeDeg = Number(
    (slopesFlat.reduce((a, b) => a + b, 0) / Math.max(1, slopesFlat.length)).toFixed(2)
  );
  const maxSlopeDeg = Number(Math.max(...slopesFlat).toFixed(2));
  const meanSlopePct = Number((Math.tan(deg2rad(meanSlopeDeg)) * 100).toFixed(2));

  let domAspectDeg = 0;
  if (aspectsSin.length > 0) {
    const avgSin = aspectsSin.reduce((a, b) => a + b, 0) / aspectsSin.length;
    const avgCos = aspectsCos.reduce((a, b) => a + b, 0) / aspectsCos.length;
    domAspectDeg = ((Math.atan2(avgSin, avgCos) * 180) / Math.PI + 360) % 360;
  }

  const channelThreshold = Math.max(8, Math.round(rows * 0.6));
  const channelCells = accumFlat.filter((a) => a >= channelThreshold).length;
  const maxFlowAccumCells = Math.max(...accumFlat);
  const meanFlowAccumCells = Number(
    (accumFlat.reduce((a, b) => a + b, 0) / Math.max(1, accumFlat.length)).toFixed(1)
  );

  // Locate centroid of patch boundary cell(s) with highest flow accumulation for pour-point exit azimuth
  let pourMax = -1;
  let pourRSum = 0;
  let pourCSum = 0;
  let pourCount = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isEdge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      if (!isEdge) continue;
      const val = flowAccumGrid[r][c];
      if (val > pourMax) {
        pourMax = val;
        pourRSum = r;
        pourCSum = c;
        pourCount = 1;
      } else if (val === pourMax) {
        pourRSum += r;
        pourCSum += c;
        pourCount += 1;
      }
    }
  }
  const pourR = pourCount > 0 ? pourRSum / pourCount : midR;
  const pourC = pourCount > 0 ? pourCSum / pourCount : midC;
  const pourAzimuthDeg =
    ((Math.atan2(pourC - midC, -(pourR - midR)) * 180) / Math.PI + 360) % 360;

  const dominantSlopeClass: DestineTerrainAnalysisPayload['stats']['dominantSlopeClass'] =
    meanSlopeDeg < 1.5
      ? 'flat'
      : meanSlopeDeg < 5
      ? 'gentle'
      : meanSlopeDeg < 15
      ? 'moderate'
      : 'steep';

  return {
    slopeDegGrid,
    aspectDegGrid,
    hillshadeGrid,
    flowAccumGrid,
    stats: {
      centerElevationM: Number(elevationGrid[midR][midC].toFixed(1)),
      minElevationM,
      maxElevationM,
      meanElevationM,
      reliefM: Number((maxElevationM - minElevationM).toFixed(1)),
      centerSlopeDeg: slopeDegGrid[midR][midC],
      meanSlopeDeg,
      maxSlopeDeg,
      meanSlopePct,
      centerAspectDeg: aspectDegGrid[midR][midC],
      dominantAspectCardinal: cardinalFromDeg(domAspectDeg),
      dominantSlopeClass,
      maxFlowAccumCells,
      meanFlowAccumCells,
      drainageChannelFractionPct: Number(
        ((channelCells / Math.max(1, accumFlat.length)) * 100).toFixed(1)
      ),
      pourPointDirection: cardinalFromDeg(pourAzimuthDeg),
    },
  };
}

async function ensureGlo90Coords(
  authHeader: string,
  fetchImpl: typeof fetch
): Promise<Glo90CoordCache> {
  if (cachedGlo90Coords && Date.now() - cachedGlo90Coords.fetchedAt < TERRAIN_CACHE_TTL_MS) {
    return cachedGlo90Coords;
  }

  const [zRes, latRes, lonRes] = await Promise.all([
    fetchWithTimeout(`${COPERNICUS_GLO90_URL}/zarr.json`, { headers: { Authorization: authHeader } }, fetchImpl, 12000),
    fetchWithTimeout(`${COPERNICUS_GLO90_URL}/lat/c/0`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
    fetchWithTimeout(`${COPERNICUS_GLO90_URL}/lon/c/0`, { headers: { Authorization: authHeader } }, fetchImpl, 15000),
  ]);

  if (!zRes.ok || !latRes.ok || !lonRes.ok) {
    const bad = [zRes, latRes, lonRes].find((r) => !r.ok);
    throw new Error(`Copernicus DEM GLO-90 metadata failed (HTTP ${bad?.status ?? 502}).`);
  }

  const zJson = (await zRes.json()) as {
    consolidated_metadata?: {
      metadata?: { dsm?: { chunk_grid?: { configuration?: { chunk_shape?: number[] } } } };
    };
  };
  const chunkShape = zJson.consolidated_metadata?.metadata?.dsm?.chunk_grid?.configuration?.chunk_shape ?? [
    2400, 2400,
  ];

  const latBuf = zlib.zstdDecompressSync(Buffer.from(await latRes.arrayBuffer()));
  const lonBuf = zlib.zstdDecompressSync(Buffer.from(await lonRes.arrayBuffer()));

  cachedGlo90Coords = {
    lats: new Float64Array(latBuf.buffer, latBuf.byteOffset, latBuf.byteLength / 8),
    lons: new Float64Array(lonBuf.buffer, lonBuf.byteOffset, lonBuf.byteLength / 8),
    yChunkLen: chunkShape[0] || 2400,
    xChunkLen: chunkShape[1] || 2400,
    fetchedAt: Date.now(),
  };
  return cachedGlo90Coords;
}

export async function analyzeCopernicusTerrain(params: {
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  halfGridCells?: number; // default 12 -> 25x25 patch (~2.25km x 2.25km @ 90m)
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<DestineTerrainAnalysisPayload> {
  if (
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lon) ||
    params.lat < -85 ||
    params.lat > 85 ||
    params.lon < -180 ||
    params.lon > 180
  ) {
    throw new Error('Invalid geographic coordinates supplied for Copernicus DEM analysis.');
  }

  const apiKey = getDestineApiKey(params.apiKey);
  if (!apiKey) {
    throw new Error('DESTINE_EDH_API_KEY is not configured on the server.');
  }

  const half = Math.max(6, Math.min(16, params.halfGridCells ?? 12));
  const gridSize = half * 2 + 1;
  const cacheKey = `${params.lat.toFixed(4)},${params.lon.toFixed(4)},${gridSize}`;
  const cached = cachedTerrainByKey.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return {
      ...cached.payload,
      targetId: params.targetId,
      targetName: params.targetName,
      cached: true,
    };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const authHeader = buildDestineAuthHeader(apiKey);
  const coords = await ensureGlo90Coords(authHeader, fetchImpl);

  const withinBotswanaBounds =
    params.lon >= BOTSWANA_BBOX[0] &&
    params.lon <= BOTSWANA_BBOX[2] &&
    params.lat >= BOTSWANA_BBOX[1] &&
    params.lat <= BOTSWANA_BBOX[3];

  const isZone34S = params.lon < 24;
  const projectedZoneCode = isZone34S ? 'EPSG:32734' : 'EPSG:32735';
  const projectedZoneName = isZone34S ? 'WGS 84 / UTM zone 34S' : 'WGS 84 / UTM zone 35S';

  // O(1) index calculation from uniform Copernicus DEM grid
  const dLat = Math.abs(coords.lats[1] - coords.lats[0]);
  const dLon = Math.abs(coords.lons[1] - coords.lons[0]);
  const centerY = Math.max(
    half,
    Math.min(coords.lats.length - 1 - half, Math.round((coords.lats[0] - params.lat) / dLat))
  );
  const centerX = Math.max(
    half,
    Math.min(coords.lons.length - 1 - half, Math.round((params.lon - coords.lons[0]) / dLon))
  );

  // Metric cell spacing using local latitude
  const earthRadiusM = 6371000;
  const cellSpacingYM = Number((deg2rad(dLat) * earthRadiusM).toFixed(2));
  const cellSpacingXM = Number((deg2rad(dLon) * earthRadiusM * Math.cos(deg2rad(params.lat))).toFixed(2));

  // Determine unique GLO-90 Zarr chunks covering this 25x25 patch (usually 1 chunk!)
  const chunkKeys = new Set<string>();
  for (let dy = -half; dy <= half; dy++) {
    const gy = centerY + dy;
    const cY = Math.floor(gy / coords.yChunkLen);
    for (let dx = -half; dx <= half; dx++) {
      const gx = centerX + dx;
      const cX = Math.floor(gx / coords.xChunkLen);
      chunkKeys.add(`${cY}/${cX}`);
    }
  }

  const chunkBufs = new Map<string, Buffer>();
  await Promise.all(
    Array.from(chunkKeys).map(async (key) => {
      const res = await fetchWithTimeout(
        `${COPERNICUS_GLO90_URL}/dsm/c/${key}`,
        { headers: { Authorization: authHeader } },
        fetchImpl,
        22000
      );
      if (!res.ok) {
        throw new Error(`Copernicus DEM GLO-90 chunk (${key}) returned HTTP ${res.status}.`);
      }
      chunkBufs.set(key, Buffer.from(await res.arrayBuffer()));
    })
  );

  const blockCache = new Map<string, Buffer>();
  function readDsm(gy: number, gx: number): number {
    const cY = Math.floor(gy / coords.yChunkLen);
    const lY = gy % coords.yChunkLen;
    const cX = Math.floor(gx / coords.xChunkLen);
    const lX = gx % coords.xChunkLen;
    const cKey = `${cY}/${cX}`;
    const buf = chunkBufs.get(cKey);
    if (!buf) return NaN;
    const bs = buf.readUInt32LE(8);
    const elemIdx = lY * coords.xChunkLen + lX;
    const byteOff = elemIdx * 4;
    const bIdx = Math.floor(byteOff / bs);
    const inB = byteOff % bs;
    const bKey = `${cKey}:${bIdx}`;
    let blk = blockCache.get(bKey);
    if (!blk) {
      blk = decodeBloscZstdBlock(buf, bIdx);
      blockCache.set(bKey, blk);
    }
    const z = blk.readFloatLE(inB);
    return Number.isFinite(z) && z > -500 && z < 9000 ? z : NaN;
  }

  const elevationGrid: number[][] = [];
  for (let r = 0; r < gridSize; r++) {
    const gy = centerY - half + r;
    const row: number[] = [];
    for (let c = 0; c < gridSize; c++) {
      const gx = centerX - half + c;
      const z = readDsm(gy, gx);
      row.push(Number.isFinite(z) ? Number(z.toFixed(2)) : 0);
    }
    elevationGrid.push(row);
  }

  const derivatives = computeTerrainDerivatives(elevationGrid, cellSpacingXM, cellSpacingYM);

  const westEastProfile: TerrainProfilePoint[] = [];
  for (let c = 0; c < gridSize; c++) {
    const gx = centerX - half + c;
    westEastProfile.push({
      distanceM: Math.round((c - half) * cellSpacingXM),
      lat: Number(coords.lats[centerY].toFixed(5)),
      lon: Number(coords.lons[gx].toFixed(5)),
      elevationM: elevationGrid[half][c],
      slopeDeg: derivatives.slopeDegGrid[half][c],
    });
  }

  const southNorthProfile: TerrainProfilePoint[] = [];
  // Iterate from South (row = gridSize - 1) to North (row = 0)
  for (let idx = 0; idx < gridSize; idx++) {
    const r = gridSize - 1 - idx;
    const gy = centerY - half + r;
    southNorthProfile.push({
      distanceM: Math.round((idx - half) * cellSpacingYM),
      lat: Number(coords.lats[gy].toFixed(5)),
      lon: Number(coords.lons[centerX].toFixed(5)),
      elevationM: elevationGrid[r][half],
      slopeDeg: derivatives.slopeDegGrid[r][half],
    });
  }

  const patchBounds: [number, number, number, number] = [
    Number(coords.lons[centerX - half].toFixed(5)),
    Number(coords.lats[centerY + half].toFixed(5)),
    Number(coords.lons[centerX + half].toFixed(5)),
    Number(coords.lats[centerY - half].toFixed(5)),
  ];

  const payload: DestineTerrainAnalysisPayload = {
    targetId: params.targetId,
    targetName: params.targetName,
    lat: params.lat,
    lon: params.lon,
    datasetId: 'copernicus-dem/GLO-90-v1',
    datasetLabel: 'Copernicus DEM GLO-90 Digital Surface Model (~90 m, EGM2008)',
    surfaceModelDisclaimer:
      'Copernicus DEM is a radar-derived Digital Surface Model (DSM) referenced to the EGM2008 geoid (~90 m grid). Canopy, pit walls, and structures affect elevation; it is NOT an engineering-grade bare-earth LiDAR DTM.',
    processingEngine:
      'Pure-Node TypeScript Zarr v3 Blosc-Zstd Terrain Processor (Horn 3×3 gradient, Hillshade 315°/45°, D8 steepest-descent flow accumulation)',
    crsValidation: {
      sourceCrs: 'EPSG:9518 (WGS 84 + EGM2008 geoid height)',
      projectedZoneCode,
      projectedZoneName,
      utmItemAvailableInEdh: true,
      withinBotswanaBounds,
      cellSpacingXM,
      cellSpacingYM,
    },
    gridSize,
    patchBounds,
    stats: derivatives.stats,
    hillshadeGrid: derivatives.hillshadeGrid,
    elevationGrid,
    flowAccumGrid: derivatives.flowAccumGrid,
    westEastProfile,
    southNorthProfile,
    license: 'Copernicus DEM Licence (ESA / Airbus)',
    externalPublicationAllowed: true,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  cachedTerrainByKey.set(cacheKey, { expiresAt: Date.now() + TERRAIN_CACHE_TTL_MS, payload });
  recordDestineRequestSuccess('GLO-90');
  return payload;
}
