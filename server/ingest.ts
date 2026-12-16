import type {
  AssetObservation,
  AssetRiskScore,
  Era5BaselinePoint,
  PolygonRiskRecord,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import { activateAllSources, activateEnsembleProbeConnector } from './connectors.ts';
import { getDbAdapter, type AssetObservationWithSoil } from './db.ts';
import { getGeoCatalog, type GeoPolygonCentroid } from './geoCatalog.ts';
import { computeAssetLinks, syncOsmAssetFootprints } from './lineage.ts';
import {
  buildBaselineLookupByRegion,
  computePolygonRiskSeries,
  findNearestAdm1Name,
  getDayOfYear,
  observationsToRiskScores,
  type PolygonDailyStepInput,
} from './riskEngine.ts';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const INITIAL_BACKOFF_MS = 30 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
export const OPEN_METEO_MAX_BATCH = 90; // Strictly <= 100 locations per Open-Meteo request

let consecutiveFailures = 0;
let nextRetryAtMs = 0;

export function getIngestBackoffDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** (failures - 1));
}

export function recordIngestOutcome(ok: boolean, nowMs: number = Date.now()): void {
  if (ok) {
    consecutiveFailures = 0;
    nextRetryAtMs = 0;
  } else {
    consecutiveFailures += 1;
    nextRetryAtMs = nowMs + getIngestBackoffDelayMs(consecutiveFailures);
  }
}

export function getIngestBackoffState() {
  return {
    consecutiveFailures,
    nextRetryAt: nextRetryAtMs > 0 ? new Date(nextRetryAtMs).toISOString() : null,
  };
}

export function resetIngestBackoff(): void {
  consecutiveFailures = 0;
  nextRetryAtMs = 0;
}

export function chunkArray<T>(items: T[], size: number = OPEN_METEO_MAX_BATCH): T[][] {
  const safeSize = Math.max(1, Math.min(100, size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

let ingestPromise: Promise<{
  skipped: boolean;
  status: 'ok' | 'partial' | 'failed';
  rowsUpserted: number;
  polygonRowsUpserted?: number;
  sources: Record<string, string>;
  error: string | null;
}> | null = null;

export function isIngestRunning(): boolean {
  return ingestPromise !== null;
}

interface OpenMeteoDailyPayload {
  daily?: {
    time?: string[];
    precipitation_sum?: (number | null)[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    et0_fao_evapotranspiration?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
    river_discharge?: (number | null)[];
  };
  hourly?: {
    time?: string[];
    soil_moisture_0_to_7cm?: (number | null)[];
  };
}

function buildSyntheticObservationsForAsset(
  asset: TwinAsset,
  fetchedAt: string
): AssetObservation[] {
  const obs: AssetObservation[] = [];
  const today = new Date();
  for (let offset = -14; offset <= 7; offset++) {
    const dt = new Date(today.getTime() + offset * 86400000);
    const date = dt.toISOString().slice(0, 10);
    const isForecast = offset > 0;
    const latOffset = Math.abs(asset.lat + 22) * 0.4;
    const dayPhase = Math.sin((offset + 14) * 0.55);
    const precipMm = offset === -2 || offset === 2 ? Number((6 + latOffset).toFixed(1)) : 0;
    const tempMaxC = Number((30.5 + latOffset * 0.8 + dayPhase * 2.5).toFixed(1));
    const tempMinC = Number((17.0 + dayPhase * 1.5).toFixed(1));
    const et0Mm = Number((4.4 + dayPhase * 0.6).toFixed(2));
    obs.push({
      assetId: asset.id,
      date,
      isForecast,
      precipMm,
      tempMaxC,
      tempMinC,
      et0Mm,
      windMaxKmh: Number((14 + Math.abs(dayPhase) * 6).toFixed(1)),
      riverDischargeM3s:
        asset.sector.includes('Water') || asset.sector.includes('Ecology') ? 12.4 : null,
      source: 'synthetic-fallback',
      fetchedAt,
    });
  }
  return obs;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 15000): Promise<unknown> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return await res.json();
  } catch (err) {
    clearTimeout(tid);
    throw err;
  }
}

async function fetchJsonWithRetry(
  url: string,
  timeoutMs = 15000,
  retries = 2
): Promise<unknown> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchJsonWithTimeout(url, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        const is429 = err instanceof Error && /HTTP 429/i.test(err.message);
        const delayMs = is429 ? 1800 * (attempt + 1) : 450 * (attempt + 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Open-Meteo request failed');
}

function aggregateHourlySoilMoistureToDaily(
  hourly?: OpenMeteoDailyPayload['hourly']
): Map<string, number> {
  const sums = new Map<string, { sum: number; count: number }>();
  const times = hourly?.time;
  const values = hourly?.soil_moisture_0_to_7cm;
  if (!Array.isArray(times) || !Array.isArray(values)) return new Map();

  for (let i = 0; i < times.length; i++) {
    const val = values[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    const day = String(times[i]).slice(0, 10);
    const cur = sums.get(day);
    if (cur) {
      cur.sum += val;
      cur.count += 1;
    } else {
      sums.set(day, { sum: val, count: 1 });
    }
  }

  const out = new Map<string, number>();
  for (const [day, agg] of sums.entries()) {
    out.set(day, Number((agg.sum / agg.count).toFixed(4)));
  }
  return out;
}

export async function ensureEra5Baselines(options?: {
  archiveBaseUrl?: string;
}): Promise<{ ok: boolean; regionsLoaded: number; error?: string }> {
  const db = getDbAdapter();
  const baselineCount = await db.countEra5Baselines();
  if (baselineCount >= 365) {
    return { ok: true, regionsLoaded: Math.round(baselineCount / 366) };
  }

  const catalog = getGeoCatalog();
  const regions = catalog.adm1;
  if (regions.length === 0) {
    return { ok: false, regionsLoaded: 0, error: 'No ADM1 regions loaded for ERA5 baseline.' };
  }

  // 5 representative Botswana climate zones in 1 single HTTP call to respect Open-Meteo archive quota
  const climateZones = [
    { key: 'South-East', lat: -24.65, lon: 25.91 },
    { key: 'Central', lat: -22.52, lon: 27.12 },
    { key: 'North-East', lat: -21.17, lon: 27.51 },
    { key: 'North-West', lat: -19.98, lon: 23.42 },
    { key: 'Kalahari-West', lat: -21.70, lon: 21.65 },
  ];

  const archiveHost = options?.archiveBaseUrl || 'https://archive-api.open-meteo.com/v1/archive';
  const fetchedAt = new Date().toISOString();
  const rows: Era5BaselinePoint[] = [];

  try {
    let payloads: OpenMeteoDailyPayload[];
    const batchLats = climateZones.map((z) => z.lat.toFixed(4)).join(',');
    const batchLons = climateZones.map((z) => z.lon.toFixed(4)).join(',');
    const batchUrl = `${archiveHost}?latitude=${batchLats}&longitude=${batchLons}&start_date=1995-01-01&end_date=2024-12-31&daily=temperature_2m_max,precipitation_sum&timezone=Africa%2FGaborone`;

    try {
      const rawBatch = await fetchJsonWithRetry(batchUrl, 32000, 1);
      payloads = (Array.isArray(rawBatch) ? rawBatch : [rawBatch]) as OpenMeteoDailyPayload[];
    } catch {
      // Fallback to throttled sequential per-zone requests if the multi-location call hits quota/timeout
      payloads = [];
      for (let i = 0; i < climateZones.length; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 900));
        const z = climateZones[i];
        const url = `${archiveHost}?latitude=${z.lat.toFixed(4)}&longitude=${z.lon.toFixed(4)}&start_date=1995-01-01&end_date=2024-12-31&daily=temperature_2m_max,precipitation_sum&timezone=Africa%2FGaborone`;
        const raw = await fetchJsonWithRetry(url, 28000, 1);
        payloads.push((Array.isArray(raw) ? raw[0] : raw) as OpenMeteoDailyPayload);
      }
    }

    const zoneSeries = new Map<string, Array<{ doy: number; tMean: number; tStd: number; pMean: number; pStd: number }>>();

    climateZones.forEach((zone, idx) => {
      const p = payloads[idx] ?? payloads[0];
      const times = p?.daily?.time ?? [];
      const tmaxs = p?.daily?.temperature_2m_max ?? [];
      const precips = p?.daily?.precipitation_sum ?? [];
      if (times.length === 0) return;

      const doyTemps: number[][] = Array.from({ length: 367 }, () => []);
      const doyPrecip30: number[][] = Array.from({ length: 367 }, () => []);

      let rolling30 = 0;
      const window: number[] = [];
      for (let i = 0; i < times.length; i++) {
        const pr = typeof precips[i] === 'number' && Number.isFinite(precips[i]) ? Number(precips[i]) : 0;
        window.push(pr);
        rolling30 += pr;
        if (window.length > 30) {
          rolling30 -= window.shift()!;
        }
        const doy = getDayOfYear(times[i]);
        const tm = tmaxs[i];
        if (typeof tm === 'number' && Number.isFinite(tm)) {
          doyTemps[doy].push(tm);
        }
        if (window.length >= 15) {
          doyPrecip30[doy].push(rolling30);
        }
      }

      const list: Array<{ doy: number; tMean: number; tStd: number; pMean: number; pStd: number }> = [];
      for (let doy = 1; doy <= 366; doy++) {
        const tSamples: number[] = [];
        const pSamples: number[] = [];
        for (let offset = -7; offset <= 7; offset++) {
          let d = doy + offset;
          if (d < 1) d += 365;
          if (d > 366) d -= 365;
          tSamples.push(...doyTemps[d]);
          pSamples.push(...doyPrecip30[d]);
        }
        const tMean =
          tSamples.length > 0 ? tSamples.reduce((a, b) => a + b, 0) / tSamples.length : 29.0;
        const tVar =
          tSamples.length > 1
            ? tSamples.reduce((a, b) => a + (b - tMean) ** 2, 0) / tSamples.length
            : 9.0;
        const pMean =
          pSamples.length > 0 ? pSamples.reduce((a, b) => a + b, 0) / pSamples.length : 28.0;
        const pVar =
          pSamples.length > 1
            ? pSamples.reduce((a, b) => a + (b - pMean) ** 2, 0) / pSamples.length
            : 400.0;

        list.push({
          doy,
          tMean: Number(tMean.toFixed(2)),
          tStd: Number(Math.max(1.2, Math.sqrt(tVar)).toFixed(2)),
          pMean: Number(pMean.toFixed(2)),
          pStd: Number(Math.max(8, Math.sqrt(pVar)).toFixed(2)),
        });
      }
      zoneSeries.set(zone.key, list);
    });

    for (const region of regions) {
      let nearest = climateZones[0];
      let bestDist = Infinity;
      for (const z of climateZones) {
        const d = (z.lat - region.lat) ** 2 + (z.lon - region.lon) ** 2;
        if (d < bestDist) {
          bestDist = d;
          nearest = z;
        }
      }
      const series = zoneSeries.get(nearest.key) || [];
      for (const pt of series) {
        rows.push({
          regionKey: region.name,
          doy: pt.doy,
          tempMaxMeanC: pt.tMean,
          tempMaxStdC: pt.tStd,
          precip30dMeanMm: pt.pMean,
          precip30dStdMm: pt.pStd,
          source: `open-meteo-era5-1995-2024 (${nearest.key})`,
          fetchedAt,
        });
      }
    }

    await db.upsertEra5Baselines(rows);
    return { ok: rows.length > 0, regionsLoaded: regions.length };
  } catch (err) {
    return {
      ok: false,
      regionsLoaded: 0,
      error: err instanceof Error ? err.message : 'ERA5 baseline fetch failed',
    };
  }
}

export async function ingestPolygonRisks(options?: {
  forecastBaseUrl?: string;
  floodBaseUrl?: string;
  fetchedAt?: string;
}): Promise<{
  rowsUpserted: number;
  h3Count: number;
  catchmentCount: number;
  adm1Count: number;
  hasEra5Baseline: boolean;
  floodLive: boolean;
  error: string | null;
}> {
  const catalog = getGeoCatalog();
  const fetchedAt = options?.fetchedAt || new Date().toISOString();
  const forecastHost = options?.forecastBaseUrl || 'https://api.open-meteo.com/v1/forecast';
  const floodHost = options?.floodBaseUrl || 'https://flood-api.open-meteo.com/v1/flood';

  const targets: GeoPolygonCentroid[] = [
    ...catalog.h3Res4,
    ...catalog.catchments,
    ...catalog.adm1,
  ];
  if (targets.length === 0) {
    return {
      rowsUpserted: 0,
      h3Count: 0,
      catchmentCount: 0,
      adm1Count: 0,
      hasEra5Baseline: false,
      floodLive: false,
      error: 'No static polygon centroids found in /public/geo.',
    };
  }

  const db = getDbAdapter();
  const baselines = await db.listEra5Baselines();
  const baselineMap = buildBaselineLookupByRegion(baselines);
  const hasEra5Baseline = baselines.length > 0;
  const fallbackBaseline = baselineMap.values().next().value;

  const polyBatchSize = 60;
  const forecastBatches = chunkArray(targets, polyBatchSize);
  const forecastByTargetIdx = new Map<number, OpenMeteoDailyPayload>();

  for (let bIdx = 0; bIdx < forecastBatches.length; bIdx++) {
    const batch = forecastBatches[bIdx];
    const lats = batch.map((t) => t.lat.toFixed(4)).join(',');
    const lons = batch.map((t) => t.lon.toFixed(4)).join(',');
    const url = `${forecastHost}?latitude=${lats}&longitude=${lons}&daily=precipitation_sum,temperature_2m_max,et0_fao_evapotranspiration&hourly=soil_moisture_0_to_7cm&past_days=14&forecast_days=8&timezone=Africa%2FGaborone`;
    const raw = await fetchJsonWithRetry(url, 20000, 2);
    const payloads = (Array.isArray(raw) ? raw : [raw]) as OpenMeteoDailyPayload[];
    batch.forEach((_, idx) => {
      const globalIdx = bIdx * polyBatchSize + idx;
      forecastByTargetIdx.set(globalIdx, payloads[idx] ?? payloads[0]);
    });
  }

  // Fetch GloFAS river discharge for catchments + adm1
  const hydroTargets = [...catalog.catchments, ...catalog.adm1];
  const hydroBatches = chunkArray(hydroTargets, polyBatchSize);
  const dischargeByPolygonKey = new Map<string, Map<string, number | null>>();
  let floodLive = false;

  try {
    for (const batch of hydroBatches) {
      const lats = batch.map((t) => t.lat.toFixed(4)).join(',');
      const lons = batch.map((t) => t.lon.toFixed(4)).join(',');
      const url = `${floodHost}?latitude=${lats}&longitude=${lons}&daily=river_discharge&past_days=14&forecast_days=8`;
      const raw = await fetchJsonWithRetry(url, 18000, 2);
      const payloads = (Array.isArray(raw) ? raw : [raw]) as OpenMeteoDailyPayload[];
      batch.forEach((t, idx) => {
        const daily = (payloads[idx] ?? payloads[0])?.daily;
        const dates = daily?.time ?? [];
        const vals = daily?.river_discharge ?? [];
        const byDate = new Map<string, number | null>();
        dates.forEach((d, dIdx) => {
          const v = vals[dIdx];
          byDate.set(d, typeof v === 'number' && Number.isFinite(v) ? v : null);
        });
        dischargeByPolygonKey.set(`${t.layer}:${t.polygonId}`, byDate);
      });
    }
    floodLive = true;
  } catch {
    floodLive = false;
  }

  const allRecords: PolygonRiskRecord[] = [];
  const sourceTag = [
    'open-meteo-forecast',
    floodLive ? 'glofas' : null,
    hasEra5Baseline ? 'era5-baseline' : null,
  ]
    .filter(Boolean)
    .join('+');

  targets.forEach((t, idx) => {
    const fPayload = forecastByTargetIdx.get(idx);
    const daily = fPayload?.daily;
    const dates = daily?.time ?? [];
    if (dates.length === 0) return;

    const smByDay = aggregateHourlySoilMoistureToDaily(fPayload?.hourly);
    const dischargeMap = dischargeByPolygonKey.get(`${t.layer}:${t.polygonId}`);

    const dailyInputs: PolygonDailyStepInput[] = dates.map((date, dIdx) => ({
      date,
      precipMm:
        typeof daily?.precipitation_sum?.[dIdx] === 'number' &&
        Number.isFinite(daily.precipitation_sum[dIdx])
          ? Number(daily.precipitation_sum[dIdx])
          : null,
      tempMaxC:
        typeof daily?.temperature_2m_max?.[dIdx] === 'number' &&
        Number.isFinite(daily.temperature_2m_max[dIdx])
          ? Number(daily.temperature_2m_max[dIdx])
          : null,
      et0Mm:
        typeof daily?.et0_fao_evapotranspiration?.[dIdx] === 'number' &&
        Number.isFinite(daily.et0_fao_evapotranspiration[dIdx])
          ? Number(daily.et0_fao_evapotranspiration[dIdx])
          : null,
      soilMoisture: smByDay.get(date) ?? null,
      dischargeM3s: dischargeMap?.get(date) ?? null,
    }));

    const isOkavango =
      t.adm1Name.toLowerCase().includes('north-west') ||
      t.adm1Name.toLowerCase().includes('ngamiland') ||
      (t.lat > -20.5 && t.lon < 24.2);

    const rows = computePolygonRiskSeries(
      {
        polygonId: t.polygonId,
        layer: t.layer,
        regionKey: t.adm1Name,
        subAreaKm2: t.subAreaKm2,
        isOkavango,
        baselineByDoy: baselineMap.get(t.adm1Name) ?? fallbackBaseline,
        source: sourceTag,
        fetchedAt,
      },
      dailyInputs
    );
    allRecords.push(...rows);
  });

  const rowsUpserted = await db.upsertPolygonRisks(allRecords);
  return {
    rowsUpserted,
    h3Count: catalog.h3Res4.length,
    catchmentCount: catalog.catchments.length,
    adm1Count: catalog.adm1.length,
    hasEra5Baseline,
    floodLive,
    error: null,
  };
}

export async function runIngest(options?: {
  forceSynthetic?: boolean;
  forecastBaseUrl?: string;
  floodBaseUrl?: string;
  archiveBaseUrl?: string;
  allowSyntheticFallback?: boolean;
  skipPolygons?: boolean;
}): Promise<{
  skipped: boolean;
  status: 'ok' | 'partial' | 'failed';
  rowsUpserted: number;
  polygonRowsUpserted?: number;
  sources: Record<string, string>;
  error: string | null;
}> {
  if (ingestPromise) {
    const res = await ingestPromise;
    return { ...res, skipped: true };
  }

  ingestPromise = (async () => {
    const db = getDbAdapter();
    await db.init();
    const startedAt = new Date().toISOString();
    const assets = await db.listAssets();
    const fetchedAt = new Date().toISOString();
    const todayStr = fetchedAt.slice(0, 10);
    const sources: Record<string, string> = {};
    const errors: string[] = [];

    if (options?.forceSynthetic) {
      const obsAll: AssetObservation[] = [];
      const scoresAll: AssetRiskScore[] = [];
      for (const a of assets) {
        const list = buildSyntheticObservationsForAsset(a, fetchedAt);
        obsAll.push(...list);
        scoresAll.push(...observationsToRiskScores(a, list, fetchedAt));
      }
      const rowsUpserted = await db.upsertObservationsAndScores(obsAll, scoresAll);
      await db.syncAlertsFromRiskScores(assets, scoresAll);
      sources['open-meteo-forecast'] = 'synthetic';
      sources['open-meteo-flood'] = 'unavailable';
      await db.insertIngestRun('ok', sources, rowsUpserted, null, startedAt, new Date().toISOString());
      recordIngestOutcome(true);
      return {
        skipped: false,
        status: 'ok' as const,
        rowsUpserted,
        sources,
        error: null,
      };
    }

    const lats = assets.map((a) => a.lat.toFixed(4)).join(',');
    const lons = assets.map((a) => a.lon.toFixed(4)).join(',');
    const forecastHost = options?.forecastBaseUrl || 'https://api.open-meteo.com/v1/forecast';
    const floodHost = options?.floodBaseUrl || 'https://flood-api.open-meteo.com/v1/flood';

    const forecastUrl = `${forecastHost}?latitude=${lats}&longitude=${lons}&daily=precipitation_sum,temperature_2m_max,temperature_2m_min,et0_fao_evapotranspiration,wind_speed_10m_max&hourly=soil_moisture_0_to_7cm&past_days=14&forecast_days=8&timezone=Africa%2FGaborone`;
    const floodUrl = `${floodHost}?latitude=${lats}&longitude=${lons}&daily=river_discharge&past_days=14&forecast_days=8`;

    let forecastPayloads: OpenMeteoDailyPayload[] | null = null;
    let floodPayloads: OpenMeteoDailyPayload[] | null = null;
    const reqStartMs = Date.now();

    const [forecastRes, floodRes] = await Promise.allSettled([
      fetchJsonWithRetry(forecastUrl, 15000, 2),
      fetchJsonWithRetry(floodUrl, 15000, 2),
    ]);
    const reqLatencyMs = Date.now() - reqStartMs;

    if (forecastRes.status === 'fulfilled') {
      const raw = forecastRes.value;
      forecastPayloads = Array.isArray(raw)
        ? (raw as OpenMeteoDailyPayload[])
        : [raw as OpenMeteoDailyPayload];
      sources['open-meteo-forecast'] = 'live';
      await db.updateDataSourceState('open-meteo-forecast', {
        status: 'live',
        lastSyncAt: fetchedAt,
        lastError: null,
        latencyMs: reqLatencyMs,
      });
    } else {
      sources['open-meteo-forecast'] = 'unavailable';
      const msg =
        forecastRes.reason instanceof Error
          ? forecastRes.reason.message
          : 'Open-Meteo Forecast unavailable';
      errors.push(msg);
      await db.updateDataSourceState('open-meteo-forecast', {
        status: 'error',
        lastError: msg,
        latencyMs: reqLatencyMs,
      });
    }

    if (floodRes.status === 'fulfilled') {
      const raw = floodRes.value;
      floodPayloads = Array.isArray(raw)
        ? (raw as OpenMeteoDailyPayload[])
        : [raw as OpenMeteoDailyPayload];
      sources['open-meteo-flood'] = 'live';
      await db.updateDataSourceState('open-meteo-flood', {
        status: 'live',
        lastSyncAt: fetchedAt,
        lastError: null,
        latencyMs: reqLatencyMs,
      });
    } else {
      sources['open-meteo-flood'] = 'unavailable';
      const msg =
        floodRes.reason instanceof Error
          ? floodRes.reason.message
          : 'Open-Meteo Flood API unavailable';
      errors.push(msg);
      await db.updateDataSourceState('open-meteo-flood', {
        status: 'unavailable',
        lastError: msg,
        latencyMs: reqLatencyMs,
      });
    }

    // Never silently fabricate data if live forecast fails!
    if (!forecastPayloads || forecastPayloads.length === 0) {
      const existingObs = await db.listObservations();
      const finishedAt = new Date().toISOString();

      if (existingObs.length > 0 || !options?.allowSyntheticFallback) {
        const msg =
          errors.join('; ') ||
          'Live Open-Meteo Forecast unavailable; preserving last stored observations.';
        await db.insertIngestRun('failed', sources, 0, msg, startedAt, finishedAt);
        recordIngestOutcome(false);
        return {
          skipped: false,
          status: 'failed' as const,
          rowsUpserted: 0,
          sources,
          error: msg,
        };
      }

      const obsAll: AssetObservation[] = [];
      const scoresAll: AssetRiskScore[] = [];
      for (const a of assets) {
        const list = buildSyntheticObservationsForAsset(a, fetchedAt);
        obsAll.push(...list);
        scoresAll.push(...observationsToRiskScores(a, list, fetchedAt));
      }
      const rowsUpserted = await db.upsertObservationsAndScores(obsAll, scoresAll);
      await db.syncAlertsFromRiskScores(assets, scoresAll);
      sources['open-meteo-forecast'] = 'synthetic';
      await db.insertIngestRun('partial', sources, rowsUpserted, errors.join('; '), startedAt, finishedAt);
      recordIngestOutcome(true);
      return {
        skipped: false,
        status: 'partial' as const,
        rowsUpserted,
        sources,
        error: errors.join('; '),
      };
    }

    const hadEra5Before = (await db.countEra5Baselines()) >= 365;
    if (!options?.skipPolygons) {
      const era5StartMs = Date.now();
      try {
        const era5Res = await ensureEra5Baselines({
          archiveBaseUrl: options?.archiveBaseUrl,
        });
        sources['open-meteo-era5'] = era5Res.ok ? 'live' : 'unavailable';
        const era5Count = await db.countEra5Baselines();
        await db.updateDataSourceState('open-meteo-era5', {
          status: era5Res.ok ? 'live' : 'unavailable',
          lastSyncAt: era5Res.ok ? fetchedAt : undefined,
          lastError: era5Res.error ?? null,
          recordCount: era5Count,
          latencyMs: Date.now() - era5StartMs,
        });
        if (!era5Res.ok && era5Res.error) {
          errors.push(`ERA5 baseline: ${era5Res.error}`);
        }
      } catch (err) {
        sources['open-meteo-era5'] = 'unavailable';
        const msg = err instanceof Error ? err.message : 'ERA5 baseline failed';
        errors.push(msg);
        await db.updateDataSourceState('open-meteo-era5', {
          status: 'error',
          lastError: msg,
          latencyMs: Date.now() - era5StartMs,
        });
      }
    }
    const era5NewlyLoaded = !hadEra5Before && (await db.countEra5Baselines()) >= 365;
    const baselines = await db.listEra5Baselines();
    const baselineMap = buildBaselineLookupByRegion(baselines);
    const fallbackBaseline = baselineMap.values().next().value;

    const allObservations: AssetObservationWithSoil[] = [];
    const allScores: AssetRiskScore[] = [];

    assets.forEach((asset, idx) => {
      const fPayload = forecastPayloads![idx] ?? forecastPayloads![0];
      const daily = fPayload?.daily;
      const dates = daily?.time ?? [];
      if (dates.length === 0) return;

      const smByDay = aggregateHourlySoilMoistureToDaily(fPayload?.hourly);
      const floodDaily = floodPayloads?.[idx]?.daily;
      const dischargeByDate = new Map<string, number | null>();
      if (floodDaily?.time && floodDaily?.river_discharge) {
        floodDaily.time.forEach((d, dIdx) => {
          const val = floodDaily.river_discharge?.[dIdx];
          dischargeByDate.set(d, typeof val === 'number' && Number.isFinite(val) ? val : null);
        });
      }

      const assetObs: AssetObservationWithSoil[] = [];
      dates.forEach((date, i) => {
        const precip = daily?.precipitation_sum?.[i];
        const tmax = daily?.temperature_2m_max?.[i];
        const tmin = daily?.temperature_2m_min?.[i];
        const et0 = daily?.et0_fao_evapotranspiration?.[i];
        const wind = daily?.wind_speed_10m_max?.[i];
        const discharge = dischargeByDate.get(date) ?? null;

        assetObs.push({
          assetId: asset.id,
          date,
          isForecast: date > todayStr,
          precipMm:
            typeof precip === 'number' && Number.isFinite(precip) ? Number(precip.toFixed(2)) : null,
          tempMaxC:
            typeof tmax === 'number' && Number.isFinite(tmax) ? Number(tmax.toFixed(1)) : null,
          tempMinC:
            typeof tmin === 'number' && Number.isFinite(tmin) ? Number(tmin.toFixed(1)) : null,
          et0Mm: typeof et0 === 'number' && Number.isFinite(et0) ? Number(et0.toFixed(2)) : null,
          windMaxKmh:
            typeof wind === 'number' && Number.isFinite(wind) ? Number(wind.toFixed(1)) : null,
          riverDischargeM3s: discharge !== null ? Number(discharge.toFixed(2)) : null,
          soilMoisture: smByDay.get(date) ?? null,
          source: discharge !== null ? 'open-meteo-forecast+flood' : 'open-meteo-forecast',
          fetchedAt,
        });
      });

      const regionKey = findNearestAdm1Name(asset.lat, asset.lon);
      const assetBaseline = baselineMap.get(regionKey) ?? fallbackBaseline;
      allObservations.push(...assetObs);
      allScores.push(...observationsToRiskScores(asset, assetObs, fetchedAt, assetBaseline));
    });

    const rowsUpserted = await db.upsertObservationsAndScores(allObservations, allScores);
    await db.syncAlertsFromRiskScores(assets, allScores);

    await db.updateDataSourceState('open-meteo-forecast', {
      status: 'live',
      lastSyncAt: fetchedAt,
      lastError: null,
      recordCount: allObservations.length,
      latencyMs: reqLatencyMs,
    });
    if (sources['open-meteo-flood'] === 'live') {
      const hydroRows = allObservations.filter((o) => o.riverDischargeM3s !== null).length;
      await db.updateDataSourceState('open-meteo-flood', {
        status: 'live',
        lastSyncAt: fetchedAt,
        lastError: null,
        recordCount: hydroRows,
        latencyMs: reqLatencyMs,
      });
    }

    let polygonRowsUpserted = 0;
    if (!options?.skipPolygons) {
      const polyStartMs = Date.now();
      const polyStats = await db.getPolygonRiskStats();
      const polyAgeMs = polyStats.latestFetchedAt
        ? Date.now() - Date.parse(polyStats.latestFetchedAt)
        : Infinity;
      const isPolygonFresh =
        !era5NewlyLoaded && polyStats.count > 0 && Number.isFinite(polyAgeMs) && polyAgeMs < 15 * 60 * 1000;

      if (isPolygonFresh) {
        polygonRowsUpserted = polyStats.count;
        sources['polygon-risk'] = 'live';
        await db.updateDataSourceState('polygon-risk', {
          status: 'live',
          lastSyncAt: polyStats.latestFetchedAt ?? fetchedAt,
          lastError: null,
          recordCount: polygonRowsUpserted,
          latencyMs: 0,
        });
      } else {
        try {
          const polyRes = await ingestPolygonRisks({
            forecastBaseUrl: forecastHost,
            floodBaseUrl: floodHost,
            fetchedAt,
          });
          polygonRowsUpserted = polyRes.rowsUpserted;
          sources['polygon-risk'] = polygonRowsUpserted > 0 ? 'live' : 'unavailable';
          await db.updateDataSourceState('polygon-risk', {
            status: polygonRowsUpserted > 0 ? 'live' : 'unavailable',
            lastSyncAt: fetchedAt,
            lastError: polyRes.error,
            recordCount: polygonRowsUpserted,
            latencyMs: Date.now() - polyStartMs,
          });
        } catch (err) {
          sources['polygon-risk'] = polyStats.count > 0 ? 'live' : 'unavailable';
          const msg = err instanceof Error ? err.message : 'Polygon risk ingest failed';
          errors.push(msg);
          await db.updateDataSourceState('polygon-risk', {
            status: polyStats.count > 0 ? 'stale' : 'error',
            lastError: msg,
            recordCount: polyStats.count,
            latencyMs: Date.now() - polyStartMs,
          });
        }
      }

      // Compute asset lineage, best-effort OSM footprints, and activate satellite/fire/ensemble connectors
      try {
        await computeAssetLinks(assets);
        const fpCount = (await db.listAssetFootprints()).length;
        if (fpCount < 4) {
          await syncOsmAssetFootprints();
        }
        const ensOutcome = await activateEnsembleProbeConnector();
        sources['open-meteo-ensemble'] = ensOutcome.ok ? 'live' : ensOutcome.status;
        await activateAllSources();
      } catch {
        // Non-fatal lineage/connector activation failure
      }
    } else {
      await computeAssetLinks(assets);
    }

    const status = sources['open-meteo-flood'] === 'live' ? 'ok' : 'partial';
    const finishedAt = new Date().toISOString();
    const errorMsg = errors.length > 0 ? errors.join('; ') : null;
    await db.insertIngestRun(
      status,
      sources,
      rowsUpserted + polygonRowsUpserted,
      errorMsg,
      startedAt,
      finishedAt
    );
    recordIngestOutcome(true);

    return {
      skipped: false,
      status,
      rowsUpserted,
      polygonRowsUpserted,
      sources,
      error: errorMsg,
    };
  })();

  try {
    return await ingestPromise;
  } finally {
    ingestPromise = null;
  }
}

export async function shouldAutoIngest(nowMs: number = Date.now()): Promise<boolean> {
  if (consecutiveFailures > 0 && nowMs < nextRetryAtMs) {
    return false;
  }
  const db = getDbAdapter();
  const [last, sources] = await Promise.all([db.getLastIngestRun(), db.listDataSources()]);
  if (!last || last.status === 'failed' || !last.finishedAt) return true;
  if (last.sources?.['open-meteo-forecast'] === 'synthetic') return true;
  if (last.sources?.['polygon-risk'] !== 'live') return true;
  const requiredLiveKeys = [
    'open-meteo-forecast',
    'open-meteo-flood',
    'open-meteo-era5',
    'polygon-risk',
  ];
  if (
    sources.some(
      (s) => requiredLiveKeys.includes(s.key) && (s.status !== 'live' || s.recordCount === 0)
    )
  ) {
    return true;
  }
  const age = nowMs - Date.parse(last.finishedAt);
  return Number.isNaN(age) || age >= THREE_HOURS_MS;
}

export function startIngestScheduler(): NodeJS.Timeout {
  void shouldAutoIngest().then((due) => {
    if (due) void runIngest();
  });
  return setInterval(() => {
    void shouldAutoIngest().then((due) => {
      if (due) void runIngest();
    });
  }, 30 * 60 * 1000);
}

export async function getIngestHealthSummary() {
  return {
    running: isIngestRunning(),
    lastRun: await getDbAdapter().getLastIngestRun(),
    ...getIngestBackoffState(),
  };
}
