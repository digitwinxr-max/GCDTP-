import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  AssetLinkRecord,
  CesiumServiceCheck,
  CesiumServiceStatus,
  EoSceneRecord,
  FireHotspotRecord,
  GeoJsonPolygonGeometry,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';
import {
  checkDatasetAccessibility,
  checkEarthEngineHealth,
  type EarthEngineDeps,
} from './googleEarthEngine.ts';
import {
  FIRMS_DEFAULT_DAY_RANGE,
  FIRMS_DEFAULT_PRODUCTS,
  ingestFirmsHotspots,
  resolveFirmsStudyArea,
  sanitizeFirmsError,
} from './nasaFirms.ts';

const PC_STAC_SEARCH_URL = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const DEA_STAC_SEARCH_URL = 'https://explorer.digitalearth.africa/stac/search';
const EONET_WILDFIRES_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&limit=50';
const ENSEMBLE_PROBE_URL =
  'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=-24.7167&longitude=25.9167&models=ecmwf_ifs025&daily=precipitation_sum,temperature_2m_max&forecast_days=7&timezone=Africa%2FGaborone';

// Botswana bounding box [west, south, east, north]
const BOTSWANA_BBOX: [number, number, number, number] = [19.5, -27.5, 29.8, -17.5];

export interface ConnectorActivationOutcome {
  key: string;
  ok: boolean;
  status: string;
  recordCount: number;
  latencyMs: number;
  error: string | null;
}

export interface AssetEoQueryResult {
  assetId: string;
  aoiId: string;
  queriedAt: string;
  s2Scenes: EoSceneRecord[];
  wofsScenes: EoSceneRecord[];
  latestS2SceneId: string | null;
  latestWofsSceneId: string | null;
  errors: string[];
}

interface RawStacFeature {
  id?: string;
  bbox?: number[];
  properties?: {
    datetime?: string;
    'eo:cloud_cover'?: number;
  };
}

interface EonetPayload {
  events?: Array<{
    id?: string;
    title?: string;
    geometry?: Array<{
      date?: string;
      type?: string;
      coordinates?: unknown;
    }>;
  }>;
}

interface AssetSearchTarget {
  assetId: string;
  aoiId: string;
  bbox: [number, number, number, number];
  geometry: GeoJsonPolygonGeometry | null;
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 14000): Promise<Response> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(tid);
  }
}

async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  timeoutMs = 14000,
  retries = 1
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, init, timeoutMs);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Upstream request failed');
}

function normalizeBbox(
  raw?: number[],
  fallback: [number, number, number, number] = BOTSWANA_BBOX
): [number, number, number, number] {
  if (Array.isArray(raw) && raw.length >= 4) {
    const vals = raw.slice(0, 4).map(Number);
    if (vals.every((n) => Number.isFinite(n))) {
      return [vals[0], vals[1], vals[2], vals[3]];
    }
  }
  return fallback;
}

function makeCenteredBbox(
  lon: number,
  lat: number,
  deltaDeg: number
): [number, number, number, number] {
  return [
    Number((lon - deltaDeg).toFixed(4)),
    Number((lat - deltaDeg).toFixed(4)),
    Number((lon + deltaDeg).toFixed(4)),
    Number((lat + deltaDeg).toFixed(4)),
  ];
}

function resolveAssetSearchTarget(
  asset: TwinAsset,
  link?: AssetLinkRecord | null
): AssetSearchTarget {
  const verifiedAoi = AOI_REGISTRY.find(
    (a) => a.assetId === asset.id && a.verificationStatus === 'verified' && a.geometry && a.bbox
  );
  if (verifiedAoi && verifiedAoi.bbox) {
    return {
      assetId: asset.id,
      aoiId: verifiedAoi.id,
      bbox: verifiedAoi.bbox,
      geometry: verifiedAoi.geometry,
    };
  }
  return {
    assetId: asset.id,
    aoiId: link?.aoiId || `asset-${asset.id}`,
    bbox: makeCenteredBbox(asset.lon, asset.lat, 0.08),
    geometry: null,
  };
}

function mapRawStacFeatures(
  features: RawStacFeature[],
  aoiId: string,
  provider: 'pc-sentinel2' | 'dea-wofs',
  fallbackBbox: [number, number, number, number],
  fetchedAt: string
): EoSceneRecord[] {
  const out: EoSceneRecord[] = [];
  for (const f of features) {
    const dt = f.properties?.datetime;
    if (!f.id || !dt) continue;
    const cc = f.properties?.['eo:cloud_cover'];
    out.push({
      id: f.id,
      aoiId,
      provider,
      datetime: dt,
      cloudCover: typeof cc === 'number' && Number.isFinite(cc) ? Number(cc.toFixed(2)) : null,
      bbox: normalizeBbox(f.bbox, fallbackBbox),
      fetchedAt,
    });
  }
  return out;
}

async function querySentinel2ForTarget(
  target: AssetSearchTarget,
  nowIso: string
): Promise<EoSceneRecord[]> {
  const attempts: Array<{ lookbackDays: number; maxCloud: number; useIntersects: boolean }> = [
    { lookbackDays: 90, maxCloud: 40, useIntersects: Boolean(target.geometry) },
    { lookbackDays: 180, maxCloud: 70, useIntersects: false },
  ];

  for (const cfg of attempts) {
    const startWindow = new Date(Date.now() - cfg.lookbackDays * 86400000).toISOString();
    const body: Record<string, unknown> = {
      collections: ['sentinel-2-l2a'],
      datetime: `${startWindow}/${nowIso}`,
      query: { 'eo:cloud_cover': { lte: cfg.maxCloud } },
      sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      limit: 5,
    };
    if (cfg.useIntersects && target.geometry) {
      body.intersects = target.geometry;
    } else {
      body.bbox = target.bbox;
    }

    const res = await fetchWithRetry(
      PC_STAC_SEARCH_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/geo+json',
        },
        body: JSON.stringify(body),
      },
      14000,
      1
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as { features?: RawStacFeature[] };
    const mapped = mapRawStacFeatures(
      Array.isArray(data.features) ? data.features : [],
      target.aoiId,
      'pc-sentinel2',
      target.bbox,
      nowIso
    );
    if (mapped.length > 0) {
      return mapped;
    }
  }
  return [];
}

async function queryDeaWofsForTarget(
  target: AssetSearchTarget,
  nowIso: string
): Promise<EoSceneRecord[]> {
  const centerLon = (target.bbox[0] + target.bbox[2]) / 2;
  const centerLat = (target.bbox[1] + target.bbox[3]) / 2;
  const bboxes: Array<[number, number, number, number]> = [
    target.bbox,
    makeCenteredBbox(centerLon, centerLat, 0.2),
  ];

  for (const bbox of bboxes) {
    const res = await fetchWithRetry(
      DEA_STAC_SEARCH_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collections: ['wofs_ls'],
          bbox,
          sortby: [{ field: 'properties.datetime', direction: 'desc' }],
          limit: 5,
        }),
      },
      14000,
      1
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as { features?: RawStacFeature[] };
    const mapped = mapRawStacFeatures(
      Array.isArray(data.features) ? data.features : [],
      target.aoiId,
      'dea-wofs',
      bbox,
      nowIso
    );
    if (mapped.length > 0) {
      return mapped;
    }
  }
  return [];
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

export async function queryAssetEoScenes(assetId: string): Promise<AssetEoQueryResult | null> {
  const db = getDbAdapter();
  await db.init();
  const assets = await db.listAssets();
  const asset = assets.find((a) => a.id === assetId);
  if (!asset) return null;

  const link = await db.getAssetLink(assetId);
  const target = resolveAssetSearchTarget(asset, link);
  const startMs = Date.now();
  const nowIso = new Date().toISOString();
  const errors: string[] = [];

  const [s2Res, wofsRes] = await Promise.allSettled([
    querySentinel2ForTarget(target, nowIso),
    queryDeaWofsForTarget(target, nowIso),
  ]);

  const s2Scenes = s2Res.status === 'fulfilled' ? s2Res.value : [];
  const wofsScenes = wofsRes.status === 'fulfilled' ? wofsRes.value : [];

  if (s2Res.status === 'rejected') {
    errors.push(
      `Sentinel-2: ${s2Res.reason instanceof Error ? s2Res.reason.message : 'STAC error'}`
    );
  }
  if (wofsRes.status === 'rejected') {
    errors.push(
      `DE Africa WOfS: ${wofsRes.reason instanceof Error ? wofsRes.reason.message : 'WOfS STAC error'}`
    );
  }

  const allNewScenes = [...s2Scenes, ...wofsScenes];
  if (allNewScenes.length > 0) {
    await db.upsertEoScenes(allNewScenes);
  }

  const latestS2SceneId = s2Scenes[0]?.id ?? link?.latestS2SceneId ?? null;
  const latestWofsSceneId = wofsScenes[0]?.id ?? link?.latestWofsSceneId ?? null;

  await db.updateAssetLatestScenes(asset.id, {
    ...(s2Scenes[0]?.id ? { latestS2SceneId: s2Scenes[0].id } : {}),
    ...(wofsScenes[0]?.id ? { latestWofsSceneId: wofsScenes[0].id } : {}),
  });

  const latencyMs = Date.now() - startMs;
  const allScenes = await db.listEoScenes();
  if (s2Scenes.length > 0) {
    await db.updateDataSourceState('pc-sentinel2', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: null,
      recordCount: allScenes.filter((s) => s.provider === 'pc-sentinel2').length,
      latencyMs,
    });
  }
  if (wofsScenes.length > 0) {
    await db.updateDataSourceState('dea-wofs', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: null,
      recordCount: allScenes.filter((s) => s.provider === 'dea-wofs').length,
      latencyMs,
    });
  }

  return {
    assetId: asset.id,
    aoiId: target.aoiId,
    queriedAt: nowIso,
    s2Scenes,
    wofsScenes,
    latestS2SceneId,
    latestWofsSceneId,
    errors,
  };
}

async function activateSentinel2Connector(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const startMs = Date.now();
  const nowIso = new Date().toISOString();
  const [assets, links] = await Promise.all([db.listAssets(), db.listAssetLinks()]);
  const linkByAsset = new Map(links.map((l) => [l.assetId, l]));

  const scenes: EoSceneRecord[] = [];
  const errors: string[] = [];

  await runWithConcurrency(assets, 3, async (asset) => {
    const target = resolveAssetSearchTarget(asset, linkByAsset.get(asset.id));
    try {
      const aoiScenes = await querySentinel2ForTarget(target, nowIso);
      scenes.push(...aoiScenes);
      if (aoiScenes[0]) {
        await db.updateAssetLatestScenes(asset.id, { latestS2SceneId: aoiScenes[0].id });
      }
    } catch (err) {
      errors.push(`${asset.id}: ${err instanceof Error ? err.message : 'STAC error'}`);
    }
  });

  const latencyMs = Date.now() - startMs;
  if (scenes.length > 0) {
    await db.upsertEoScenes(scenes);
    const totalCount = (await db.listEoScenes()).filter((s) => s.provider === 'pc-sentinel2').length;
    await db.updateDataSourceState('pc-sentinel2', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: errors.length > 0 ? errors.join('; ') : null,
      recordCount: totalCount,
      latencyMs,
    });
    return {
      key: 'pc-sentinel2',
      ok: true,
      status: 'live',
      recordCount: totalCount,
      latencyMs,
      error: errors.length > 0 ? errors.join('; ') : null,
    };
  }

  const errMsg = errors.length > 0 ? errors.join('; ') : 'No Sentinel-2 scenes returned.';
  await db.updateDataSourceState('pc-sentinel2', {
    status: errors.length > 0 ? 'error' : 'live',
    lastSyncAt: errors.length === 0 ? nowIso : undefined,
    lastError: errors.length > 0 ? errMsg : null,
    latencyMs,
  });
  return {
    key: 'pc-sentinel2',
    ok: errors.length === 0,
    status: errors.length > 0 ? 'error' : 'live',
    recordCount: 0,
    latencyMs,
    error: errors.length > 0 ? errMsg : null,
  };
}

async function activateDeaWofsConnector(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const startMs = Date.now();
  const nowIso = new Date().toISOString();
  const [assets, links] = await Promise.all([db.listAssets(), db.listAssetLinks()]);
  const linkByAsset = new Map(links.map((l) => [l.assetId, l]));

  const scenes: EoSceneRecord[] = [];
  const errors: string[] = [];

  await runWithConcurrency(assets, 3, async (asset) => {
    const target = resolveAssetSearchTarget(asset, linkByAsset.get(asset.id));
    try {
      const aoiScenes = await queryDeaWofsForTarget(target, nowIso);
      scenes.push(...aoiScenes);
      if (aoiScenes[0]) {
        await db.updateAssetLatestScenes(asset.id, { latestWofsSceneId: aoiScenes[0].id });
      }
    } catch (err) {
      errors.push(`${asset.id}: ${err instanceof Error ? err.message : 'WOfS STAC error'}`);
    }
  });

  const latencyMs = Date.now() - startMs;
  if (scenes.length > 0) {
    await db.upsertEoScenes(scenes);
    const totalCount = (await db.listEoScenes()).filter((s) => s.provider === 'dea-wofs').length;
    await db.updateDataSourceState('dea-wofs', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: errors.length > 0 ? errors.join('; ') : null,
      recordCount: totalCount,
      latencyMs,
    });
    return {
      key: 'dea-wofs',
      ok: true,
      status: 'live',
      recordCount: totalCount,
      latencyMs,
      error: errors.length > 0 ? errors.join('; ') : null,
    };
  }

  const errMsg = errors.length > 0 ? errors.join('; ') : 'No WOfS scenes returned.';
  await db.updateDataSourceState('dea-wofs', {
    status: errors.length > 0 ? 'error' : 'live',
    lastSyncAt: errors.length === 0 ? nowIso : undefined,
    lastError: errors.length > 0 ? errMsg : null,
    latencyMs,
  });
  return {
    key: 'dea-wofs',
    ok: errors.length === 0,
    status: errors.length > 0 ? 'error' : 'live',
    recordCount: 0,
    latencyMs,
    error: errors.length > 0 ? errMsg : null,
  };
}

export async function activateActiveFireConnector(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const startMs = Date.now();
  const nowIso = new Date().toISOString();
  const firmsKey = process.env.FIRMS_MAP_KEY?.trim();

  if (firmsKey) {
    try {
      const summary = await ingestFirmsHotspots({
        areaId: 'botswana',
        products: [...FIRMS_DEFAULT_PRODUCTS],
        dayRange: FIRMS_DEFAULT_DAY_RANGE,
      });
      const latencyMs = Date.now() - startMs;
      return {
        key: 'nasa-firms',
        ok: summary.ok,
        status: summary.status,
        recordCount: summary.totalStored,
        latencyMs,
        error: summary.errors.length > 0 ? summary.errors.join('; ') : null,
      };
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      const msg = sanitizeFirmsError(err, firmsKey);
      await db.updateDataSourceState('nasa-firms', {
        status: 'error',
        lastError: msg,
        latencyMs,
      });
      return {
        key: 'nasa-firms',
        ok: false,
        status: 'error',
        recordCount: 0,
        latencyMs,
        error: msg,
      };
    }
  }

  // Fallback when FIRMS_MAP_KEY is not configured: NASA EONET open wildfires (no key required)
  try {
    const res = await fetchWithRetry(EONET_WILDFIRES_URL, undefined, 12000, 1);
    if (!res.ok) {
      throw new Error(`NASA EONET Wildfires returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as EonetPayload;
    const events = Array.isArray(payload.events) ? payload.events : [];
    const bwaArea = resolveFirmsStudyArea('botswana');
    const [west, south, east, north] = bwaArea?.bbox ?? BOTSWANA_BBOX;
    const hotspots: FireHotspotRecord[] = [];
    for (const ev of events) {
      const geoms = Array.isArray(ev.geometry) ? ev.geometry : [];
      const latestGeom = geoms[geoms.length - 1];
      const coords = latestGeom?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lon < west ||
        lon > east ||
        lat < south ||
        lat > north
      ) {
        continue;
      }
      hotspots.push({
        id: `eonet-${ev.id || `${lat.toFixed(4)}-${lon.toFixed(4)}`}`,
        provider: 'nasa-eonet',
        title: ev.title || 'EONET Open Wildfire Event',
        lat,
        lon,
        detectedAt: latestGeom?.date || nowIso,
        confidence: 'eonet-open-event',
        frp: null,
        fetchedAt: nowIso,
        source: 'nasa-eonet',
        satellite: null,
        instrument: null,
        attribution: 'NASA EONET Wildfires API',
        areaTag: 'botswana',
      });
    }

    const upsertRes = await db.upsertFireHotspots(hotspots);
    const latencyMs = Date.now() - startMs;
    await db.updateDataSourceState('nasa-firms', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: 'FIRMS_MAP_KEY not set; synced NASA EONET fallback.',
      recordCount: upsertRes.total,
      latencyMs,
    });
    return {
      key: 'nasa-firms',
      ok: true,
      status: 'live',
      recordCount: upsertRes.total,
      latencyMs,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startMs;
    const msg = err instanceof Error ? err.message : 'Active fire connector failed';
    await db.updateDataSourceState('nasa-firms', {
      status: 'error',
      lastError: msg,
      latencyMs,
    });
    return {
      key: 'nasa-firms',
      ok: false,
      status: 'error',
      recordCount: 0,
      latencyMs,
      error: msg,
    };
  }
}

export async function activateEnsembleProbeConnector(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const startMs = Date.now();
  const nowIso = new Date().toISOString();

  try {
    const res = await fetchWithRetry(ENSEMBLE_PROBE_URL, undefined, 14000, 1);
    const latencyMs = Date.now() - startMs;
    if (!res.ok) {
      throw new Error(`Open-Meteo Ensemble API returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as { daily?: { time?: unknown[] } };
    const dayCount = Array.isArray(payload.daily?.time) ? payload.daily!.time.length : 0;
    await db.updateDataSourceState('open-meteo-ensemble', {
      status: 'live',
      lastSyncAt: nowIso,
      lastError: null,
      recordCount: dayCount,
      latencyMs,
    });
    return {
      key: 'open-meteo-ensemble',
      ok: true,
      status: 'live',
      recordCount: dayCount,
      latencyMs,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startMs;
    const msg = err instanceof Error ? err.message : 'Open-Meteo Ensemble probe failed';
    await db.updateDataSourceState('open-meteo-ensemble', {
      status: 'error',
      lastError: msg,
      latencyMs,
    });
    return {
      key: 'open-meteo-ensemble',
      ok: false,
      status: 'error',
      recordCount: 0,
      latencyMs,
      error: msg,
    };
  }
}

const CESIUM_ION_API_ORIGIN = 'https://api.cesium.com';
const CESIUM_STATUS_CACHE_TTL_MS = 60 * 1000;
let cachedCesiumStatus: { expiresAt: number; value: CesiumServiceStatus } | null = null;

function sanitizeCesiumError(err: unknown, token?: string): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'Cesium ion request failed');
  if (token && token.length >= 8) {
    msg = msg.split(token).join('[REDACTED]');
    msg = msg.split(encodeURIComponent(token)).join('[REDACTED]');
  }
  msg = msg.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(/access_token=[^&\s]+/gi, 'access_token=[REDACTED]');
  return msg.slice(0, 300);
}

function stripAttributionHtml(raw: unknown): string {
  const html =
    typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object' && 'html' in raw
      ? String((raw as { html?: unknown }).html ?? '')
      : '';
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

async function probeCesiumAssetEndpoint(
  token: string,
  assetId: number,
  name: string,
  fetchImpl: typeof fetch
): Promise<CesiumServiceCheck> {
  const t0 = Date.now();
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 10000);
    let res: Response;
    try {
      res = await fetchImpl(`${CESIUM_ION_API_ORIGIN}/v1/assets/${assetId}/endpoint`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(tid);
    }
    const latencyMs = Date.now() - t0;
    if (res.status === 401 || res.status === 403) {
      return {
        status: 'auth-failed',
        assetId,
        name,
        httpStatus: res.status,
        latencyMs,
        error: `Asset ${assetId} rejected token (HTTP ${res.status}).`,
      };
    }
    if (!res.ok) {
      return {
        status: 'unavailable',
        assetId,
        name,
        httpStatus: res.status,
        latencyMs,
        error: `Asset ${assetId} endpoint returned HTTP ${res.status}.`,
      };
    }
    const payload = (await res.json()) as {
      type?: string;
      externalType?: string;
      attributions?: unknown[];
    };
    const attributions = Array.isArray(payload.attributions)
      ? payload.attributions.map(stripAttributionHtml).filter(Boolean)
      : [];
    return {
      status: 'connected',
      assetId,
      name,
      type: payload.type || payload.externalType || undefined,
      httpStatus: res.status,
      latencyMs,
      attributions,
      error: null,
    };
  } catch (err) {
    return {
      status: 'unavailable',
      assetId,
      name,
      httpStatus: null,
      latencyMs: Date.now() - t0,
      error: sanitizeCesiumError(err, token),
    };
  }
}

export async function verifyCesiumIonServices(options?: {
  forceRefresh?: boolean;
  token?: string;
  fetchImpl?: typeof fetch;
  persist?: boolean;
}): Promise<CesiumServiceStatus> {
  const checkedAt = new Date().toISOString();
  const token = (options?.token ?? process.env.VITE_CESIUM_ION_TOKEN ?? '').trim();
  const persist = options?.persist !== false;
  const fetchImpl = options?.fetchImpl ?? fetch;

  if (!token) {
    const unconf: CesiumServiceCheck = {
      status: 'unconfigured',
      name: 'Cesium ion token',
      httpStatus: null,
      latencyMs: 0,
      error: 'VITE_CESIUM_ION_TOKEN is not configured.',
    };
    const value: CesiumServiceStatus = {
      hasToken: false,
      status: 'unavailable',
      checkedAt,
      accountAssetCount: null,
      auth: unconf,
      terrain: { ...unconf, assetId: 1, name: 'Cesium World Terrain' },
      imagery: { ...unconf, assetId: 2, name: 'Bing Maps Aerial' },
      buildings3d: { ...unconf, assetId: 96188, name: 'Cesium OSM Buildings' },
      commercialNotice: null,
    };
    if (persist) {
      const db = getDbAdapter();
      await db.updateDataSourceState('cesium-terrain', {
        status: 'unavailable',
        lastError: 'VITE_CESIUM_ION_TOKEN not set; rendering on WGS84 Ellipsoid.',
        recordCount: 0,
      });
    }
    return value;
  }

  const canUseCache = !options?.token && !options?.fetchImpl && !options?.forceRefresh;
  if (canUseCache && cachedCesiumStatus && Date.now() < cachedCesiumStatus.expiresAt) {
    return cachedCesiumStatus.value;
  }

  const t0 = Date.now();
  let authCheck: CesiumServiceCheck;
  let accountAssetCount: number | null = null;
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 10000);
    let res: Response;
    try {
      res = await fetchImpl(`${CESIUM_ION_API_ORIGIN}/v1/assets?limit=25`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(tid);
    }
    const latencyMs = Date.now() - t0;
    if (res.status === 401 || res.status === 403) {
      authCheck = {
        status: 'auth-failed',
        name: 'Cesium ion authentication',
        httpStatus: res.status,
        latencyMs,
        error: `Cesium ion authentication failed (HTTP ${res.status}).`,
      };
    } else if (!res.ok) {
      authCheck = {
        status: 'unavailable',
        name: 'Cesium ion authentication',
        httpStatus: res.status,
        latencyMs,
        error: `Cesium ion assets API returned HTTP ${res.status}.`,
      };
    } else {
      const payload = (await res.json()) as { items?: unknown[] };
      accountAssetCount = Array.isArray(payload.items) ? payload.items.length : 0;
      authCheck = {
        status: 'connected',
        name: 'Cesium ion authentication',
        httpStatus: res.status,
        latencyMs,
        error: null,
      };
    }
  } catch (err) {
    authCheck = {
      status: 'unavailable',
      name: 'Cesium ion authentication',
      httpStatus: null,
      latencyMs: Date.now() - t0,
      error: sanitizeCesiumError(err, token),
    };
  }

  let terrain: CesiumServiceCheck;
  let imagery: CesiumServiceCheck;
  let buildings3d: CesiumServiceCheck;

  if (authCheck.status === 'auth-failed') {
    terrain = {
      status: 'auth-failed',
      assetId: 1,
      name: 'Cesium World Terrain',
      httpStatus: authCheck.httpStatus,
      latencyMs: 0,
      error: authCheck.error,
    };
    imagery = {
      status: 'auth-failed',
      assetId: 2,
      name: 'Bing Maps Aerial',
      httpStatus: authCheck.httpStatus,
      latencyMs: 0,
      error: authCheck.error,
    };
    buildings3d = {
      status: 'auth-failed',
      assetId: 96188,
      name: 'Cesium OSM Buildings',
      httpStatus: authCheck.httpStatus,
      latencyMs: 0,
      error: authCheck.error,
    };
  } else {
    [terrain, imagery, buildings3d] = await Promise.all([
      probeCesiumAssetEndpoint(token, 1, 'Cesium World Terrain', fetchImpl),
      probeCesiumAssetEndpoint(token, 2, 'Bing Maps Aerial', fetchImpl),
      probeCesiumAssetEndpoint(token, 96188, 'Cesium OSM Buildings', fetchImpl),
    ]);
  }

  const allAttributions = [
    ...(terrain.attributions ?? []),
    ...(imagery.attributions ?? []),
    ...(buildings3d.attributions ?? []),
  ];
  const commercialNotice = allAttributions.some((a) => /upgrade for commercial use/i.test(a))
    ? 'Cesium ion Community (non-commercial) account — upgrade required before commercial deployment.'
    : null;

  const overallStatus: CesiumServiceStatus['status'] =
    authCheck.status === 'auth-failed' || terrain.status === 'auth-failed'
      ? 'auth-failed'
      : terrain.status === 'connected' || imagery.status === 'connected'
      ? 'connected'
      : 'unavailable';

  const value: CesiumServiceStatus = {
    hasToken: true,
    status: overallStatus,
    checkedAt,
    accountAssetCount,
    auth: authCheck,
    terrain,
    imagery,
    buildings3d,
    commercialNotice,
  };

  if (!options?.token && !options?.fetchImpl) {
    cachedCesiumStatus = { expiresAt: Date.now() + CESIUM_STATUS_CACHE_TTL_MS, value };
  }

  if (persist) {
    const db = getDbAdapter();
    const issues = [authCheck, terrain, imagery]
      .filter((c) => c.status !== 'connected' && c.error)
      .map((c) => c.error as string);
    await db.updateDataSourceState('cesium-terrain', {
      status: overallStatus === 'connected' ? 'live' : 'error',
      lastSyncAt: overallStatus === 'connected' ? checkedAt : undefined,
      lastError: issues.length > 0 ? issues.join('; ') : null,
      recordCount: accountAssetCount ?? (terrain.status === 'connected' ? 1 : 0),
      latencyMs: Math.max(authCheck.latencyMs, terrain.latencyMs, imagery.latencyMs),
    });
  }

  return value;
}

async function syncConfiguredStaticSources(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const hasGoogleFlood = Boolean(process.env.GOOGLE_FLOOD_API_KEY?.trim());
  const cesium = await verifyCesiumIonServices({ forceRefresh: true });

  if (!hasGoogleFlood) {
    await db.updateDataSourceState('google-flood', {
      status: 'unavailable',
      lastError: 'GOOGLE_FLOOD_API_KEY not configured on server.',
    });
  }

  return {
    key: 'cesium-terrain',
    ok: cesium.status === 'connected',
    status: cesium.status === 'connected' ? 'live' : cesium.hasToken ? 'error' : 'unavailable',
    recordCount: cesium.accountAssetCount ?? 0,
    latencyMs: Math.max(cesium.auth.latencyMs, cesium.terrain.latencyMs, cesium.imagery.latencyMs),
    error:
      cesium.status === 'connected'
        ? null
        : cesium.auth.error || cesium.terrain.error || 'Cesium ion unavailable.',
  };
}

export async function activateGoogleEarthEngineConnectors(
  deps?: EarthEngineDeps
): Promise<ConnectorActivationOutcome[]> {
  const db = getDbAdapter();
  const nowIso = new Date().toISOString();
  const geeProbe = await checkEarthEngineHealth(deps);

  await db.updateDataSourceState('google-earth-engine', {
    status: geeProbe.status,
    lastSyncAt: geeProbe.authenticated ? nowIso : null,
    lastError: geeProbe.error,
    recordCount: geeProbe.authenticated ? 1 : 0,
    latencyMs: geeProbe.latencyMs,
  });

  const outcomes: ConnectorActivationOutcome[] = [
    {
      key: 'google-earth-engine',
      ok: geeProbe.ok,
      status: geeProbe.status,
      recordCount: geeProbe.authenticated ? 1 : 0,
      latencyMs: geeProbe.latencyMs,
      error: geeProbe.error,
    },
  ];

  if (!geeProbe.authenticated) {
    const reason = geeProbe.error || 'Google Earth Engine is not authenticated.';
    const blockedStatus = geeProbe.configured ? 'error' : 'unavailable';
    for (const key of ['google-dynamic-world', 'google-alphaearth', 'google-weathernext3'] as const) {
      await db.updateDataSourceState(key, {
        status: blockedStatus,
        lastError: reason,
        latencyMs: geeProbe.latencyMs,
      });
      outcomes.push({
        key,
        ok: false,
        status: blockedStatus,
        recordCount: 0,
        latencyMs: geeProbe.latencyMs,
        error: reason,
      });
    }
    return outcomes;
  }

  const [dwProbe, aeProbe] = await Promise.all([
    checkDatasetAccessibility('GOOGLE/DYNAMICWORLD/V1', {
      checkType: 'imageCollection',
      deps,
    }),
    checkDatasetAccessibility('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL', {
      checkType: 'imageCollection',
      deps,
    }),
  ]);

  const dwStatus = dwProbe.accessible ? 'authenticated' : dwProbe.status;
  await db.updateDataSourceState('google-dynamic-world', {
    status: dwStatus,
    lastSyncAt: dwProbe.accessible ? nowIso : null,
    lastError: dwProbe.error,
    recordCount: dwProbe.countOrBands ?? 0,
    latencyMs: dwProbe.latencyMs,
  });
  outcomes.push({
    key: 'google-dynamic-world',
    ok: dwProbe.accessible,
    status: dwStatus,
    recordCount: dwProbe.countOrBands ?? 0,
    latencyMs: dwProbe.latencyMs,
    error: dwProbe.error,
  });

  const aeStatus = aeProbe.accessible ? 'authenticated' : aeProbe.status;
  await db.updateDataSourceState('google-alphaearth', {
    status: aeStatus,
    lastSyncAt: aeProbe.accessible ? nowIso : null,
    lastError: aeProbe.accessible
      ? 'Catalog access verified; embedding extraction out of scope in Stage 1.'
      : aeProbe.error,
    recordCount: aeProbe.countOrBands ?? 0,
    latencyMs: aeProbe.latencyMs,
  });
  outcomes.push({
    key: 'google-alphaearth',
    ok: aeProbe.accessible,
    status: aeStatus,
    recordCount: aeProbe.countOrBands ?? 0,
    latencyMs: aeProbe.latencyMs,
    error: aeProbe.error,
  });

  await db.updateDataSourceState('google-weathernext3', {
    status: 'authenticated',
    lastSyncAt: nowIso,
    lastError:
      'GEE runtime authenticated; WeatherNext 3 catalog/forecast ingestion is out of scope in Stage 1.',
    recordCount: 0,
    latencyMs: geeProbe.latencyMs,
  });
  outcomes.push({
    key: 'google-weathernext3',
    ok: true,
    status: 'authenticated',
    recordCount: 0,
    latencyMs: geeProbe.latencyMs,
    error: null,
  });

  return outcomes;
}

export async function activateAllSources(): Promise<{
  activatedAt: string;
  results: ConnectorActivationOutcome[];
}> {
  const db = getDbAdapter();
  await db.init();
  const cesiumOutcome = await syncConfiguredStaticSources();

  const [settled, geeOutcomes] = await Promise.all([
    Promise.allSettled([
      activateSentinel2Connector(),
      activateDeaWofsConnector(),
      activateActiveFireConnector(),
      activateEnsembleProbeConnector(),
    ]),
    activateGoogleEarthEngineConnectors(),
  ]);

  const results: ConnectorActivationOutcome[] = [
    cesiumOutcome,
    ...settled.map((s, idx) => {
      const keys = ['pc-sentinel2', 'dea-wofs', 'nasa-firms', 'open-meteo-ensemble'];
      if (s.status === 'fulfilled') return s.value;
      return {
        key: keys[idx] || 'unknown',
        ok: false,
        status: 'error',
        recordCount: 0,
        latencyMs: 0,
        error: s.reason instanceof Error ? s.reason.message : 'Connector activation failed',
      };
    }),
    ...geeOutcomes,
  ];

  return {
    activatedAt: new Date().toISOString(),
    results,
  };
}
