import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  FireHotspotRecord,
  FirmsIngestSummary,
  FirmsKeyStatus,
  FirmsProductId,
  FirmsProductIngestStat,
  FirmsStudyArea,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';

const FIRMS_ORIGIN = 'https://firms.modaps.eosdis.nasa.gov';
const REQUEST_TIMEOUT_MS = 15000;
const KEY_STATUS_CACHE_TTL_MS = 60 * 1000;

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

export function clearFirmsCaches(): void {
  cachedBotswanaBbox = null;
  cachedKeyStatus = null;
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
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json, text/csv, text/plain;q=0.9' },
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
  if (keyStatus.status === 'auth-failed') {
    const errMsg = keyStatus.error || 'NASA FIRMS MAP_KEY authentication failed.';
    await db.updateDataSourceState('nasa-firms', {
      status: 'error',
      lastError: errMsg,
      recordCount: existingCount,
    });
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
