import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  FireHotspotRecord,
  FirmsDataAvailabilityItem,
  FirmsIngestSummary,
  FirmsKeyStatus,
  FirmsProductId,
  FirmsProductIngestStat,
  FirmsStudyArea,
  FirmsWmsLayerOption,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';

const FIRMS_ORIGIN = 'https://firms.modaps.eosdis.nasa.gov';
const REQUEST_TIMEOUT_MS = 15000;
const KEY_STATUS_CACHE_TTL_MS = 60 * 1000;
const AVAILABILITY_CACHE_TTL_MS = 15 * 60 * 1000;
const WMS_TILE_CACHE_TTL_MS = 10 * 60 * 1000;
const WMS_TILE_CACHE_MAX_ENTRIES = 200;
const WMS_UPSTREAM_WINDOW_MS = 10 * 60 * 1000;
const WMS_UPSTREAM_MAX_PER_WINDOW = 60;

export const FIRMS_ALL_PRODUCTS: readonly FirmsProductId[] = [
  'VIIRS_SNPP_NRT',
  'VIIRS_NOAA20_NRT',
  'VIIRS_NOAA21_NRT',
  'MODIS_NRT',
] as const;

export const FIRMS_VIIRS_PRODUCTS: readonly FirmsProductId[] = [
  'VIIRS_SNPP_NRT',
  'VIIRS_NOAA20_NRT',
  'VIIRS_NOAA21_NRT',
] as const;

export const FIRMS_DEFAULT_PRODUCTS: readonly FirmsProductId[] = FIRMS_ALL_PRODUCTS;
export const FIRMS_MAX_DAY_RANGE = 5;
export const FIRMS_DEFAULT_DAY_RANGE = 2;

export const FIRMS_WMS_LAYERS: readonly FirmsWmsLayerOption[] = [
  { id: 'fires_viirs_noaa20_24', label: 'VIIRS NOAA-20 (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_noaa21_24', label: 'VIIRS NOAA-21 (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_24', label: 'All VIIRS combined (24 h)', windowLabel: '24 h' },
  { id: 'fires_modis_24', label: 'MODIS Aqua/Terra (24 h)', windowLabel: '24 h' },
  { id: 'fires_viirs_noaa20_7', label: 'VIIRS NOAA-20 (7 days)', windowLabel: '7 d' },
  { id: 'fires_viirs_noaa21_7', label: 'VIIRS NOAA-21 (7 days)', windowLabel: '7 d' },
  { id: 'fires_modis_7', label: 'MODIS Aqua/Terra (7 days)', windowLabel: '7 d' },
  { id: 'fires_landsat_24', label: 'Landsat thermal (24 h)', windowLabel: '24 h' },
] as const;

const WMS_LAYER_SET = new Set<string>(FIRMS_WMS_LAYERS.map((l) => l.id));
const ALLOWED_WMS_VERSIONS = new Set(['1.1.1', '1.3.0']);
const ALLOWED_WMS_CRS = new Set(['EPSG:4326', 'EPSG:3857', 'CRS:84']);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// Verified fallback bounding box derived from public/geo/botswana-adm0.geojson (BWA, geoBoundaries gbOpen ADM0).
// Always recomputed dynamically from the GeoJSON file at runtime when present.
const VERIFIED_BWA_ADM0_BBOX_FALLBACK: [number, number, number, number] = [
  19.999, -26.9029, 29.3737, -17.7782,
];

const PRODUCT_SET = new Set<string>(FIRMS_ALL_PRODUCTS);

export interface FirmsDeps {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  geoJsonPath?: string;
}

export interface ParsedFirmsCsvResult {
  rows: FireHotspotRecord[];
  retrieved: number;
  accepted: number;
  rejected: number;
  rejectionReasons: Record<string, number>;
  invalidResponseReason: string | null;
}

let cachedBotswanaBbox: [number, number, number, number] | null = null;
let cachedKeyStatus: { expiresAt: number; value: FirmsKeyStatus } | null = null;
let cachedAvailability: { expiresAt: number; value: FirmsDataAvailabilityItem[] } | null = null;
const wmsTileCache = new Map<string, { expiresAt: number; buffer: Buffer }>();
const wmsUpstreamTimestamps: number[] = [];

export function clearFirmsCaches(): void {
  cachedBotswanaBbox = null;
  cachedKeyStatus = null;
  cachedAvailability = null;
  wmsTileCache.clear();
  wmsUpstreamTimestamps.length = 0;
}

export function sanitizeFirmsError(err: unknown, extraKey?: string): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'NASA FIRMS request failed');
  const candidates = [process.env.FIRMS_MAP_KEY?.trim(), extraKey?.trim()].filter(
    (v): v is string => Boolean(v && v.length >= 8)
  );
  for (const key of candidates) {
    msg = msg.split(key).join('[REDACTED]');
    msg = msg.split(encodeURIComponent(key)).join('[REDACTED]');
  }
  msg = msg.replace(/MAP_KEY=[^&\s'"]+/gi, 'MAP_KEY=[REDACTED]');
  msg = msg.replace(/\/area\/csv\/[^/\s]+\//gi, '/area/csv/[REDACTED]/');
  msg = msg.replace(/\/data_availability\/csv\/[^/\s]+\//gi, '/data_availability/csv/[REDACTED]/');
  msg = msg.replace(/\/wms\/fires\/[^/\s]+\//gi, '/wms/fires/[REDACTED]/');
  msg = msg.replace(/\/wfs\/[^/\s]+\/[^/\s]+\//gi, '/wfs/[REGION]/[REDACTED]/');
  msg = msg.replace(/\b[0-9a-fA-F]{32}\b/g, '[REDACTED]');
  return msg.slice(0, 400);
}

function getBotswanaAdm0Bbox(customPath?: string): {
  bbox: [number, number, number, number];
  source: string;
} {
  if (!customPath && cachedBotswanaBbox) {
    return {
      bbox: cachedBotswanaBbox,
      source: 'geoBoundaries gbOpen ADM0 (public/geo/botswana-adm0.geojson)',
    };
  }
  const fullPath =
    customPath || path.resolve(process.cwd(), 'public', 'geo', 'botswana-adm0.geojson');
  try {
    if (fs.existsSync(fullPath)) {
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as {
        features?: Array<{
          properties?: { shapeISO?: string };
          geometry?: { type?: string; coordinates?: unknown };
        }>;
      };
      const bwa = raw.features?.find(
        (f) => String(f.properties?.shapeISO || '').toUpperCase() === 'BWA'
      );
      if (bwa?.geometry?.coordinates) {
        let west = Infinity;
        let south = Infinity;
        let east = -Infinity;
        let north = -Infinity;
        const visit = (node: unknown) => {
          if (!Array.isArray(node) || node.length === 0) return;
          if (typeof node[0] === 'number' && typeof node[1] === 'number') {
            const lon = node[0];
            const lat = node[1];
            if (Number.isFinite(lon) && Number.isFinite(lat)) {
              if (lon < west) west = lon;
              if (lon > east) east = lon;
              if (lat < south) south = lat;
              if (lat > north) north = lat;
            }
            return;
          }
          for (const child of node) visit(child);
        };
        visit(bwa.geometry.coordinates);
        if (
          Number.isFinite(west) &&
          Number.isFinite(south) &&
          Number.isFinite(east) &&
          Number.isFinite(north) &&
          west < east &&
          south < north
        ) {
          const bbox: [number, number, number, number] = [
            Number(west.toFixed(6)),
            Number(south.toFixed(6)),
            Number(east.toFixed(6)),
            Number(north.toFixed(6)),
          ];
          if (!customPath) cachedBotswanaBbox = bbox;
          return {
            bbox,
            source: 'geoBoundaries gbOpen ADM0 (public/geo/botswana-adm0.geojson)',
          };
        }
      }
    }
  } catch {
    // Fall back to verified precomputed ADM0 bounding box below.
  }
  return {
    bbox: [...VERIFIED_BWA_ADM0_BBOX_FALLBACK],
    source: 'geoBoundaries gbOpen ADM0 (verified precomputed fallback)',
  };
}

export function getFirmsStudyAreas(geoJsonPath?: string): FirmsStudyArea[] {
  const bwa = getBotswanaAdm0Bbox(geoJsonPath);
  const areas: FirmsStudyArea[] = [
    {
      id: 'botswana',
      name: 'Botswana (national bounding box)',
      source: bwa.source,
      bbox: bwa.bbox,
      note: 'Rectangular bounding box enclosing Botswana (BWA ADM0); includes adjacent cross-border detections within the rectangle.',
    },
  ];
  for (const aoi of AOI_REGISTRY) {
    if (aoi.verificationStatus === 'verified' && aoi.bbox) {
      areas.push({
        id: aoi.id,
        name: aoi.name,
        source: aoi.source,
        bbox: [...aoi.bbox],
      });
    }
  }
  return areas;
}

export function resolveFirmsStudyArea(
  areaId?: string,
  geoJsonPath?: string
): FirmsStudyArea | null {
  const areas = getFirmsStudyAreas(geoJsonPath);
  if (!areaId || areaId.trim() === '' || areaId === 'botswana') {
    return areas[0];
  }
  return areas.find((a) => a.id === areaId.trim()) ?? null;
}

export function buildDeterministicFireId(parts: {
  source: string;
  satellite: string | null;
  instrument: string | null;
  acqDate: string;
  acqTime: string;
  lat: number;
  lon: number;
  version: string | null;
}): string {
  const canonical = [
    parts.source,
    parts.satellite ?? '',
    parts.instrument ?? '',
    parts.acqDate,
    parts.acqTime,
    parts.lat.toFixed(5),
    parts.lon.toFixed(5),
    parts.version ?? '',
  ].join('|');
  const digest = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
  return `firms-${digest}`;
}

export function normalizeFireConfidence(
  raw: string | null | undefined
): 'high' | 'nominal' | 'low' | 'unknown' {
  if (!raw) return 'unknown';
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'h' || trimmed === 'high') return 'high';
  if (trimmed === 'n' || trimmed === 'nominal') return 'nominal';
  if (trimmed === 'l' || trimmed === 'low') return 'low';
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    if (num >= 80) return 'high';
    if (num >= 30) return 'nominal';
    if (num >= 0) return 'low';
  }
  return 'unknown';
}

function parseOptionalNumber(raw: string | undefined, decimals?: number): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return typeof decimals === 'number' ? Number(num.toFixed(decimals)) : num;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseFirmsCsvRows(
  csvText: string,
  options: {
    source: FirmsProductId;
    fetchedAt: string;
    bbox?: [number, number, number, number];
    areaTag?: string;
  }
): ParsedFirmsCsvResult {
  const { source, fetchedAt, bbox, areaTag } = options;
  const trimmed = csvText.trim();
  const rejectionReasons: Record<string, number> = {};
  const reject = (reason: string) => {
    rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
  };

  if (!trimmed) {
    return {
      rows: [],
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      rejectionReasons,
      invalidResponseReason: 'Empty response body from NASA FIRMS.',
    };
  }
  if (/invalid\s+map[_\s]?key/i.test(trimmed)) {
    return {
      rows: [],
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      rejectionReasons,
      invalidResponseReason: 'NASA FIRMS rejected MAP_KEY as invalid.',
    };
  }
  if (/^(<!doctype|<html|\{)/i.test(trimmed)) {
    return {
      rows: [],
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      rejectionReasons,
      invalidResponseReason: 'NASA FIRMS returned non-CSV response.',
    };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (name: string) => headers.indexOf(name);

  const latIdx = idx('latitude');
  const lonIdx = idx('longitude');
  const dateIdx = idx('acq_date');
  const timeIdx = idx('acq_time');

  if (latIdx < 0 || lonIdx < 0 || dateIdx < 0 || timeIdx < 0) {
    return {
      rows: [],
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      rejectionReasons,
      invalidResponseReason: `Missing required CSV header columns in ${source} response.`,
    };
  }

  const brightIdx = idx('bright_ti4') >= 0 ? idx('bright_ti4') : idx('brightness');
  const bright2Idx = idx('bright_ti5') >= 0 ? idx('bright_ti5') : idx('bright_t31');
  const scanIdx = idx('scan');
  const trackIdx = idx('track');
  const satIdx = idx('satellite');
  const instIdx = idx('instrument');
  const confIdx = idx('confidence');
  const verIdx = idx('version');
  const frpIdx = idx('frp');
  const dnIdx = idx('daynight');

  const retrieved = Math.max(0, lines.length - 1);
  const rows: FireHotspotRecord[] = [];
  const seenIds = new Set<string>();
  const provider: FireHotspotRecord['provider'] =
    source === 'MODIS_NRT' ? 'nasa-firms-modis' : 'nasa-firms-viirs';
  const defaultInstrument = source === 'MODIS_NRT' ? 'MODIS' : 'VIIRS';

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 4) {
      reject('short_row');
      continue;
    }

    const latRaw = cols[latIdx];
    const lonRaw = cols[lonIdx];
    if (!latRaw || !lonRaw) {
      reject('missing_coordinates');
      continue;
    }
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      reject('invalid_coordinates');
      continue;
    }

    if (bbox) {
      const [west, south, east, north] = bbox;
      const eps = 0.0005;
      if (lon < west - eps || lon > east + eps || lat < south - eps || lat > north + eps) {
        reject('outside_bbox');
        continue;
      }
    }

    const acqDate = (cols[dateIdx] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(acqDate) || Number.isNaN(Date.parse(`${acqDate}T00:00:00Z`))) {
      reject('invalid_acq_date');
      continue;
    }

    const acqTimeRaw = (cols[timeIdx] || '').trim();
    if (!/^\d{1,4}$/.test(acqTimeRaw)) {
      reject('invalid_acq_time');
      continue;
    }
    const acqTime = acqTimeRaw.padStart(4, '0');
    const hh = Number(acqTime.slice(0, 2));
    const mm = Number(acqTime.slice(2, 4));
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      reject('invalid_acq_time');
      continue;
    }
    const detectedAt = `${acqDate}T${acqTime.slice(0, 2)}:${acqTime.slice(2, 4)}:00Z`;
    if (Number.isNaN(Date.parse(detectedAt))) {
      reject('invalid_timestamp');
      continue;
    }

    const satellite = satIdx >= 0 && cols[satIdx] ? cols[satIdx] : null;
    const instrument = instIdx >= 0 && cols[instIdx] ? cols[instIdx] : null;
    const confidence = confIdx >= 0 && cols[confIdx] ? cols[confIdx] : null;
    const version = verIdx >= 0 && cols[verIdx] ? cols[verIdx] : null;
    const dnRaw = dnIdx >= 0 && cols[dnIdx] ? cols[dnIdx].toUpperCase() : '';
    const daynight: 'D' | 'N' | null = dnRaw === 'D' || dnRaw === 'N' ? dnRaw : null;

    const brightness = brightIdx >= 0 ? parseOptionalNumber(cols[brightIdx], 2) : null;
    const brightness2 = bright2Idx >= 0 ? parseOptionalNumber(cols[bright2Idx], 2) : null;
    const scan = scanIdx >= 0 ? parseOptionalNumber(cols[scanIdx], 3) : null;
    const track = trackIdx >= 0 ? parseOptionalNumber(cols[trackIdx], 3) : null;
    const frp = frpIdx >= 0 ? parseOptionalNumber(cols[frpIdx], 2) : null;

    const id = buildDeterministicFireId({
      source,
      satellite,
      instrument,
      acqDate,
      acqTime,
      lat,
      lon,
      version,
    });
    if (seenIds.has(id)) {
      reject('duplicate_in_batch');
      continue;
    }
    seenIds.add(id);

    const sensorLabel = [instrument || defaultInstrument, satellite].filter(Boolean).join(' ');
    rows.push({
      id,
      provider,
      title: `${sensorLabel} thermal observation (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
      lat,
      lon,
      detectedAt,
      confidence,
      frp,
      fetchedAt,
      source,
      satellite,
      instrument,
      brightness,
      brightness2,
      scan,
      track,
      acqDate,
      acqTime,
      version,
      daynight,
      attribution: `NASA FIRMS (${source})`,
      areaTag: areaTag ?? null,
    });
  }

  return {
    rows,
    retrieved,
    accepted: rows.length,
    rejected: retrieved - rows.length,
    rejectionReasons,
    invalidResponseReason: null,
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
  accept = 'application/json, text/csv, text/plain;q=0.9'
): Promise<Response> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: accept },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(tid);
  }
}

export async function checkFirmsKeyStatus(
  deps?: FirmsDeps & { forceRefresh?: boolean }
): Promise<FirmsKeyStatus> {
  const now = deps?.now ? deps.now() : new Date();
  const checkedAt = now.toISOString();
  const apiKey = (deps?.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();

  if (!apiKey) {
    return {
      configured: false,
      status: 'unconfigured',
      valid: false,
      transactionLimit: null,
      currentTransactions: null,
      transactionInterval: null,
      checkedAt,
      error: 'FIRMS_MAP_KEY is not configured on the server.',
    };
  }

  const canUseCache = !deps?.apiKey && !deps?.fetchImpl && !deps?.forceRefresh;
  if (canUseCache && cachedKeyStatus && Date.now() < cachedKeyStatus.expiresAt) {
    return cachedKeyStatus.value;
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const url = `${FIRMS_ORIGIN}/mapserver/mapkey_status/?MAP_KEY=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetchWithTimeout(fetchImpl, url, 10000);
    const bodyText = await res.text();
    const safeBody = sanitizeFirmsError(bodyText, apiKey);

    const isRateLimited =
      /exceeded.*transaction|exceeding allowed transaction|transaction\/time limit/i.test(safeBody);

    if (res.status === 429 || (res.status === 403 && isRateLimited)) {
      return {
        configured: true,
        status: 'unavailable',
        valid: false,
        transactionLimit: null,
        currentTransactions: null,
        transactionInterval: '10 minutes',
        checkedAt,
        error:
          'NASA FIRMS 10-minute transaction limit exceeded or key temporarily rejected (HTTP ' +
          res.status +
          '). Wait for the 10-minute window to reset and retry.',
      };
    }

    if (res.status === 401 || res.status === 403 || /invalid\s+map[_\s]?key/i.test(safeBody)) {
      const value: FirmsKeyStatus = {
        configured: true,
        status: 'auth-failed',
        valid: false,
        transactionLimit: null,
        currentTransactions: null,
        transactionInterval: null,
        checkedAt,
        error: 'NASA FIRMS MAP_KEY authentication failed.',
      };
      if (!deps?.apiKey && !deps?.fetchImpl) {
        cachedKeyStatus = { expiresAt: Date.now() + KEY_STATUS_CACHE_TTL_MS, value };
      }
      return value;
    }

    if (!res.ok) {
      return {
        configured: true,
        status: 'unavailable',
        valid: false,
        transactionLimit: null,
        currentTransactions: null,
        transactionInterval: null,
        checkedAt,
        error: `NASA FIRMS status endpoint returned HTTP ${res.status}.`,
      };
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(bodyText) as Record<string, unknown>;
    } catch {
      return {
        configured: true,
        status: 'unavailable',
        valid: false,
        transactionLimit: null,
        currentTransactions: null,
        transactionInterval: null,
        checkedAt,
        error: 'NASA FIRMS status endpoint returned unexpected non-JSON payload.',
      };
    }

    const limit = parseOptionalNumber(
      parsed.transaction_limit !== undefined ? String(parsed.transaction_limit) : undefined
    );
    const current = parseOptionalNumber(
      parsed.current_transactions !== undefined ? String(parsed.current_transactions) : undefined
    );
    const interval =
      typeof parsed.transaction_interval === 'string' && parsed.transaction_interval.trim()
        ? parsed.transaction_interval.trim()
        : null;

    if (limit === null || limit <= 0) {
      return {
        configured: true,
        status: 'auth-failed',
        valid: false,
        transactionLimit: limit,
        currentTransactions: current,
        transactionInterval: interval,
        checkedAt,
        error: 'NASA FIRMS MAP_KEY returned no valid transaction allowance.',
      };
    }

    const value: FirmsKeyStatus = {
      configured: true,
      status: 'connected',
      valid: true,
      transactionLimit: limit,
      currentTransactions: current ?? 0,
      transactionInterval: interval,
      checkedAt,
      error: null,
    };
    if (!deps?.apiKey && !deps?.fetchImpl) {
      cachedKeyStatus = { expiresAt: Date.now() + KEY_STATUS_CACHE_TTL_MS, value };
    }
    return value;
  } catch (err) {
    return {
      configured: true,
      status: 'unavailable',
      valid: false,
      transactionLimit: null,
      currentTransactions: null,
      transactionInterval: null,
      checkedAt,
      error: `Unable to reach NASA FIRMS status endpoint: ${sanitizeFirmsError(err, apiKey)}`,
    };
  }
}

export async function fetchFirmsDataAvailability(
  deps?: FirmsDeps & { forceRefresh?: boolean }
): Promise<FirmsDataAvailabilityItem[]> {
  const apiKey = (deps?.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();
  if (!apiKey) return [];

  const isDefaultRuntime = !deps?.apiKey && !deps?.fetchImpl;
  if (isDefaultRuntime && !deps?.forceRefresh && cachedAvailability && Date.now() < cachedAvailability.expiresAt) {
    return cachedAvailability.value;
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const url = `${FIRMS_ORIGIN}/api/data_availability/csv/${encodeURIComponent(apiKey)}/all`;
  try {
    const res = await fetchWithTimeout(fetchImpl, url, 10000);
    if (!res.ok) return cachedAvailability?.value ?? [];
    const text = await res.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];
    const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
    const idIdx = header.indexOf('data_id');
    const minIdx = header.indexOf('min_date');
    const maxIdx = header.indexOf('max_date');
    if (idIdx < 0 || minIdx < 0 || maxIdx < 0) return [];
    const items: FirmsDataAvailabilityItem[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]);
      const dataId = (cols[idIdx] ?? '').trim();
      const minDate = (cols[minIdx] ?? '').trim();
      const maxDate = (cols[maxIdx] ?? '').trim();
      if (dataId && /^\d{4}-\d{2}-\d{2}$/.test(minDate) && /^\d{4}-\d{2}-\d{2}$/.test(maxDate)) {
        items.push({ dataId, minDate, maxDate });
      }
    }
    if (isDefaultRuntime && items.length > 0) {
      cachedAvailability = { expiresAt: Date.now() + AVAILABILITY_CACHE_TTL_MS, value: items };
    }
    return items;
  } catch {
    return cachedAvailability?.value ?? [];
  }
}

export interface ValidatedFirmsWmsParams {
  version: '1.1.1' | '1.3.0';
  layers: string;
  crs: 'EPSG:4326' | 'EPSG:3857' | 'CRS:84';
  bbox: [number, number, number, number];
  width: number;
  height: number;
  transparent: boolean;
}

export function validateFirmsWmsQuery(
  rawQuery: Record<string, unknown>
): { ok: true; params: ValidatedFirmsWmsParams } | { ok: false; error: string } {
  const pick = (name: string): string => {
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(rawQuery)) {
      if (k.toLowerCase() === target && typeof v === 'string') return v.trim();
    }
    return '';
  };

  const service = (pick('service') || 'WMS').toUpperCase();
  if (service !== 'WMS') {
    return { ok: false, error: 'Only SERVICE=WMS is supported.' };
  }
  const request = (pick('request') || 'GetMap').toLowerCase();
  if (request !== 'getmap') {
    return { ok: false, error: 'Only REQUEST=GetMap is supported on this proxy.' };
  }
  const version = pick('version') || '1.1.1';
  if (!ALLOWED_WMS_VERSIONS.has(version)) {
    return { ok: false, error: 'VERSION must be 1.1.1 or 1.3.0.' };
  }
  const format = (pick('format') || 'image/png').toLowerCase();
  if (format !== 'image/png') {
    return { ok: false, error: 'Only FORMAT=image/png is supported.' };
  }
  const layers = pick('layers');
  if (!layers || !WMS_LAYER_SET.has(layers)) {
    return { ok: false, error: 'Requested LAYERS value is not in the verified FIRMS WMS allowlist.' };
  }
  const crs = (version === '1.3.0' ? pick('crs') || pick('srs') : pick('srs') || pick('crs')).toUpperCase() || 'EPSG:4326';
  if (!ALLOWED_WMS_CRS.has(crs)) {
    return { ok: false, error: 'SRS/CRS must be EPSG:4326, EPSG:3857, or CRS:84.' };
  }
  const widthRaw = Number(pick('width') || '256');
  const heightRaw = Number(pick('height') || '256');
  if (!Number.isFinite(widthRaw) || !Number.isFinite(heightRaw)) {
    return { ok: false, error: 'WIDTH and HEIGHT must be finite integers between 64 and 512.' };
  }
  const width = Math.round(widthRaw);
  const height = Math.round(heightRaw);
  if (width < 64 || width > 512 || height < 64 || height > 512) {
    return { ok: false, error: 'WIDTH and HEIGHT must be between 64 and 512 pixels.' };
  }
  const bboxParts = pick('bbox').split(',').map((s) => Number(s.trim()));
  if (bboxParts.length !== 4 || bboxParts.some((n) => !Number.isFinite(n))) {
    return { ok: false, error: 'BBOX must contain 4 finite comma-separated numbers.' };
  }
  const [minX, minY, maxX, maxY] = bboxParts as [number, number, number, number];
  if (minX >= maxX || minY >= maxY) {
    return { ok: false, error: 'BBOX minimum coordinates must be less than maximum coordinates.' };
  }
  const isGeographic = crs === 'EPSG:4326' || crs === 'CRS:84';
  if (isGeographic) {
    const isLatFirst = version === '1.3.0' && crs === 'EPSG:4326';
    const latMin = isLatFirst ? minX : minY;
    const latMax = isLatFirst ? maxX : maxY;
    const lonMin = isLatFirst ? minY : minX;
    const lonMax = isLatFirst ? maxY : maxX;
    if (latMin < -90.001 || latMax > 90.001 || lonMin < -180.001 || lonMax > 180.001) {
      return { ok: false, error: 'Geographic BBOX is outside valid longitude/latitude bounds.' };
    }
  } else {
    const limit = 20037508.5;
    if (minX < -limit || maxX > limit || minY < -limit || maxY > limit) {
      return { ok: false, error: 'EPSG:3857 BBOX is outside valid Web Mercator bounds.' };
    }
  }
  const transparent = pick('transparent').toLowerCase() !== 'false';
  return {
    ok: true,
    params: {
      version: version as '1.1.1' | '1.3.0',
      layers,
      crs: crs as 'EPSG:4326' | 'EPSG:3857' | 'CRS:84',
      bbox: [minX, minY, maxX, maxY],
      width,
      height,
      transparent,
    },
  };
}

export async function proxyFirmsWmsGetMap(
  params: ValidatedFirmsWmsParams,
  deps?: FirmsDeps
): Promise<
  | { ok: true; status: 200; buffer: Buffer; cached: boolean }
  | { ok: false; status: 429 | 502 | 503; error: string }
> {
  const apiKey = (deps?.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'FIRMS_MAP_KEY is not configured on the server.' };
  }

  const cacheKey = `${params.version}|${params.layers}|${params.crs}|${params.bbox.map((n) => n.toFixed(4)).join(',')}|${params.width}x${params.height}|${params.transparent ? '1' : '0'}`;
  const useCache = !deps?.apiKey && !deps?.fetchImpl;
  const nowMs = Date.now();
  if (useCache) {
    const hit = wmsTileCache.get(cacheKey);
    if (hit && nowMs < hit.expiresAt) {
      return { ok: true, status: 200, buffer: hit.buffer, cached: true };
    }
    if (hit) wmsTileCache.delete(cacheKey);

    while (wmsUpstreamTimestamps.length > 0 && nowMs - wmsUpstreamTimestamps[0] > WMS_UPSTREAM_WINDOW_MS) {
      wmsUpstreamTimestamps.shift();
    }
    if (wmsUpstreamTimestamps.length >= WMS_UPSTREAM_MAX_PER_WINDOW) {
      return {
        ok: false,
        status: 429,
        error: 'Server WMS tile budget reached (max 60 uncached NASA FIRMS tiles per 10 minutes).',
      };
    }
  }

  const qs = new URLSearchParams({
    SERVICE: 'WMS',
    REQUEST: 'GetMap',
    VERSION: params.version,
    LAYERS: params.layers,
    STYLES: '',
    FORMAT: 'image/png',
    TRANSPARENT: params.transparent ? 'TRUE' : 'FALSE',
    WIDTH: String(params.width),
    HEIGHT: String(params.height),
    BBOX: params.bbox.join(','),
  });
  qs.set(params.version === '1.3.0' ? 'CRS' : 'SRS', params.crs);
  const url = `${FIRMS_ORIGIN}/mapserver/wms/fires/${encodeURIComponent(apiKey)}/?${qs.toString()}`;

  if (useCache) {
    wmsUpstreamTimestamps.push(nowMs);
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  try {
    const res = await fetchWithTimeout(fetchImpl, url, REQUEST_TIMEOUT_MS, 'image/png');
    if (res.status === 403 || res.status === 429) {
      return {
        ok: false,
        status: 429,
        error: 'NASA FIRMS WMS temporarily rejected the request (quota exceeded or invalid key).',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        error: `NASA FIRMS WMS upstream returned HTTP ${res.status}.`,
      };
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (!contentType.includes('image/png') || buf.length < 8 || !buf.subarray(0, 4).equals(PNG_MAGIC)) {
      return {
        ok: false,
        status: 502,
        error: 'NASA FIRMS WMS returned a non-PNG response.',
      };
    }
    if (useCache) {
      if (wmsTileCache.size >= WMS_TILE_CACHE_MAX_ENTRIES) {
        const oldestKey = wmsTileCache.keys().next().value;
        if (oldestKey) wmsTileCache.delete(oldestKey);
      }
      wmsTileCache.set(cacheKey, { expiresAt: Date.now() + WMS_TILE_CACHE_TTL_MS, buffer: buf });
    }
    return { ok: true, status: 200, buffer: buf, cached: false };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `Unable to reach NASA FIRMS WMS: ${sanitizeFirmsError(err, apiKey)}`,
    };
  }
}

export function normalizeFirmsProducts(raw?: unknown): FirmsProductId[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [...FIRMS_DEFAULT_PRODUCTS];
  }
  const seen = new Set<FirmsProductId>();
  const out: FirmsProductId[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const upper = item.trim().toUpperCase();
    if (PRODUCT_SET.has(upper) && !seen.has(upper as FirmsProductId)) {
      seen.add(upper as FirmsProductId);
      out.push(upper as FirmsProductId);
    }
  }
  return out.length > 0 ? out : [...FIRMS_DEFAULT_PRODUCTS];
}

export function clampFirmsDayRange(raw?: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return FIRMS_DEFAULT_DAY_RANGE;
  return Math.max(1, Math.min(FIRMS_MAX_DAY_RANGE, Math.round(num)));
}

let inFlightIngest: Promise<FirmsIngestSummary> | null = null;

export async function ingestFirmsHotspots(options?: {
  areaId?: string;
  products?: unknown;
  dayRange?: unknown;
  deps?: FirmsDeps;
}): Promise<FirmsIngestSummary> {
  const isDefaultRuntime = !options?.deps?.fetchImpl && !options?.deps?.apiKey;
  if (isDefaultRuntime && inFlightIngest) {
    return inFlightIngest;
  }
  const promise = runFirmsIngest(options).finally(() => {
    if (isDefaultRuntime) inFlightIngest = null;
  });
  if (isDefaultRuntime) {
    inFlightIngest = promise;
  }
  return promise;
}

async function runFirmsIngest(options?: {
  areaId?: string;
  products?: unknown;
  dayRange?: unknown;
  deps?: FirmsDeps;
}): Promise<FirmsIngestSummary> {
  const deps = options?.deps;
  const now = deps?.now ? deps.now() : new Date();
  const ingestedAt = now.toISOString();
  const apiKey = (deps?.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();
  const fetchImpl = deps?.fetchImpl ?? fetch;

  const area = resolveFirmsStudyArea(options?.areaId, deps?.geoJsonPath);
  if (!area) {
    throw new Error(`Unknown study area ID: ${String(options?.areaId ?? '')}`);
  }
  const products = normalizeFirmsProducts(options?.products);
  const dayRange = clampFirmsDayRange(options?.dayRange);

  const db = getDbAdapter();
  await db.init();
  const existingCount = (await db.listFireHotspots()).length;

  if (!apiKey) {
    return {
      ok: false,
      status: 'unavailable',
      area,
      dayRange,
      productsTested: products,
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      inserted: 0,
      updated: 0,
      totalStored: existingCount,
      perProduct: [],
      errors: ['FIRMS_MAP_KEY is not configured on the server.'],
      keyStatus: {
        configured: false,
        status: 'unconfigured',
        valid: false,
        transactionLimit: null,
        currentTransactions: null,
        transactionInterval: null,
        checkedAt: ingestedAt,
        error: 'FIRMS_MAP_KEY is not configured on the server.',
      },
      ingestedAt,
    };
  }

  const keyStatus = await checkFirmsKeyStatus({ ...deps, forceRefresh: true });
  if (
    keyStatus.status === 'auth-failed' ||
    (keyStatus.status === 'unavailable' && /transaction limit/i.test(keyStatus.error ?? ''))
  ) {
    const isQuota = keyStatus.status === 'unavailable';
    const errMsg = keyStatus.error || 'NASA FIRMS MAP_KEY authentication failed.';
    if (!isQuota || existingCount === 0) {
      await db.updateDataSourceState('nasa-firms', {
        status: 'error',
        lastError: errMsg,
        recordCount: existingCount,
      });
    } else {
      await db.updateDataSourceState('nasa-firms', {
        lastError: errMsg,
        recordCount: existingCount,
      });
    }
    return {
      ok: false,
      status: 'error',
      area,
      dayRange,
      productsTested: products,
      retrieved: 0,
      accepted: 0,
      rejected: 0,
      inserted: 0,
      updated: 0,
      totalStored: existingCount,
      perProduct: [],
      errors: [errMsg],
      keyStatus,
      ingestedAt,
    };
  }

  const bboxStr = area.bbox.join(',');
  const perProduct: FirmsProductIngestStat[] = [];
  const errors: string[] = [];
  const combinedById = new Map<string, FireHotspotRecord>();
  let totalRetrieved = 0;
  let totalAccepted = 0;
  let totalRejected = 0;
  let totalLatencyMs = 0;
  let succeededProducts = 0;

  for (const product of products) {
    const t0 = Date.now();
    const url = `${FIRMS_ORIGIN}/api/area/csv/${encodeURIComponent(
      apiKey
    )}/${product}/${bboxStr}/${dayRange}`;
    try {
      const res = await fetchWithTimeout(fetchImpl, url, REQUEST_TIMEOUT_MS);
      const latencyMs = Date.now() - t0;
      totalLatencyMs += latencyMs;
      const bodyText = await res.text();

      if (!res.ok) {
        const msg =
          res.status === 401 || res.status === 403
            ? `${product}: authentication failed (HTTP ${res.status})`
            : `${product}: HTTP ${res.status}`;
        errors.push(msg);
        perProduct.push({
          product,
          ok: false,
          httpStatus: res.status,
          retrieved: 0,
          accepted: 0,
          rejected: 0,
          latencyMs,
          error: msg,
        });
        continue;
      }

      const parsed = parseFirmsCsvRows(bodyText, {
        source: product,
        fetchedAt: ingestedAt,
        bbox: area.bbox,
        areaTag: area.id,
      });

      if (parsed.invalidResponseReason) {
        const msg = `${product}: ${sanitizeFirmsError(parsed.invalidResponseReason, apiKey)}`;
        errors.push(msg);
        perProduct.push({
          product,
          ok: false,
          httpStatus: res.status,
          retrieved: 0,
          accepted: 0,
          rejected: 0,
          latencyMs,
          error: msg,
        });
        continue;
      }

      succeededProducts++;
      totalRetrieved += parsed.retrieved;
      totalAccepted += parsed.accepted;
      totalRejected += parsed.rejected;
      for (const row of parsed.rows) {
        if (!combinedById.has(row.id)) {
          combinedById.set(row.id, row);
        }
      }
      perProduct.push({
        product,
        ok: true,
        httpStatus: res.status,
        retrieved: parsed.retrieved,
        accepted: parsed.accepted,
        rejected: parsed.rejected,
        latencyMs,
        error: null,
      });
    } catch (err) {
      const latencyMs = Date.now() - t0;
      totalLatencyMs += latencyMs;
      const msg = `${product}: ${sanitizeFirmsError(err, apiKey)}`;
      errors.push(msg);
      perProduct.push({
        product,
        ok: false,
        httpStatus: null,
        retrieved: 0,
        accepted: 0,
        rejected: 0,
        latencyMs,
        error: msg,
      });
    }
  }

  // Invalidate cached key status so subsequent status checks report updated transaction count.
  if (!deps?.apiKey && !deps?.fetchImpl) {
    cachedKeyStatus = null;
  }

  if (succeededProducts === 0) {
    const errSummary = errors.join('; ') || 'All NASA FIRMS product requests failed.';
    await db.updateDataSourceState('nasa-firms', {
      status: 'error',
      lastError: errSummary,
      recordCount: existingCount,
      latencyMs: totalLatencyMs,
    });
    return {
      ok: false,
      status: 'error',
      area,
      dayRange,
      productsTested: products,
      retrieved: totalRetrieved,
      accepted: totalAccepted,
      rejected: totalRejected,
      inserted: 0,
      updated: 0,
      totalStored: existingCount,
      perProduct,
      errors,
      keyStatus,
      ingestedAt,
    };
  }

  const upsertResult = await db.upsertFireHotspots(Array.from(combinedById.values()));
  await db.updateDataSourceState('nasa-firms', {
    status: 'live',
    lastSyncAt: ingestedAt,
    lastError: errors.length > 0 ? errors.join('; ') : null,
    recordCount: upsertResult.total,
    latencyMs: totalLatencyMs,
  });

  return {
    ok: true,
    status: 'live',
    area,
    dayRange,
    productsTested: products,
    retrieved: totalRetrieved,
    accepted: totalAccepted,
    rejected: totalRejected,
    inserted: upsertResult.inserted,
    updated: upsertResult.updated,
    totalStored: upsertResult.total,
    perProduct,
    errors,
    keyStatus,
    ingestedAt,
  };
}
