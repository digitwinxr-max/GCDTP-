import { AOI_REGISTRY } from '../src/data/aoiRegistry.ts';
import type {
  AssetLinkRecord,
  EoSceneRecord,
  FireHotspotRecord,
  GeoJsonPolygonGeometry,
  TwinAsset,
} from '../src/types/gcdtp.ts';
import { getDbAdapter } from './db.ts';
import {
  FIRMS_DEFAULT_PRODUCTS,
  FIRMS_MAX_DAY_RANGE,
  ingestFirmsHotspots,
  resolveFirmsStudyArea,
  sanitizeFirmsError,
} from './nasaFirms.ts';
import { checkDestineStatus } from './destineEdh.ts';
import { getNotwaneChirpsPrelimRainfall } from '../src/utils/chirpsPrelimService.ts';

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
        dayRange: FIRMS_MAX_DAY_RANGE,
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

async function syncConfiguredStaticSources(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const hasCesiumIon = Boolean(process.env.VITE_CESIUM_ION_TOKEN?.trim());
  const nowIso = new Date().toISOString();
  const status = hasCesiumIon ? 'live' : 'on-demand';

  await db.updateDataSourceState('cesium-ion', {
    status,
    lastSyncAt: nowIso,
    lastError: null,
    recordCount: hasCesiumIon ? 4 : 3,
    latencyMs: 0,
  });

  return {
    key: 'cesium-ion',
    ok: true,
    status,
    recordCount: hasCesiumIon ? 4 : 3,
    latencyMs: 0,
    error: null,
  };
}

export async function activateChirpsConnector(): Promise<ConnectorActivationOutcome> {
  const db = getDbAdapter();
  const startMs = Date.now();
  try {
    const payload = await getNotwaneChirpsPrelimRainfall();
    const latencyMs = Date.now() - startMs;
    const count = (payload.regionalCells?.length ?? 0) + (payload.cells?.length ?? 0);
    const mappedStatus =
      payload.status === 'ok' ? 'live' : payload.status === 'stale' ? 'stale' : 'unavailable';
    await db.updateDataSourceState('chirps-prelim', {
      status: mappedStatus,
      lastSyncAt: payload.retrievedAt,
      lastError: payload.status === 'unavailable' ? payload.reason : null,
      recordCount: count,
      latencyMs,
    });
    return {
      key: 'chirps-prelim',
      ok: payload.status !== 'unavailable',
      status: mappedStatus,
      recordCount: count,
      latencyMs,
      error: payload.status === 'unavailable' ? payload.reason : null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startMs;
    const msg = err instanceof Error ? err.message : 'CHIRPS activation failed.';
    await db.updateDataSourceState('chirps-prelim', {
      status: 'unavailable',
      lastError: msg,
      latencyMs,
    });
    return {
      key: 'chirps-prelim',
      ok: false,
      status: 'unavailable',
      recordCount: 0,
      latencyMs,
      error: msg,
    };
  }
}

export async function activateAllSources(): Promise<{
  activatedAt: string;
  results: ConnectorActivationOutcome[];
}> {
  const db = getDbAdapter();
  await db.init();
  const staticOutcome = await syncConfiguredStaticSources();

  const settled = await Promise.allSettled([
    activateSentinel2Connector(),
    activateDeaWofsConnector(),
    activateActiveFireConnector(),
    activateEnsembleProbeConnector(),
    activateChirpsConnector(),
    (async (): Promise<ConnectorActivationOutcome> => {
      const t0 = Date.now();
      const statusPayload = await checkDestineStatus({ forceRefresh: true });
      const latencyMs = Date.now() - t0;
      const mappedStatus =
        statusPayload.status === 'connected'
          ? 'live'
          : statusPayload.status === 'unconfigured'
          ? 'on-demand'
          : 'error';
      return {
        key: 'destine-edh',
        ok: statusPayload.valid,
        status: mappedStatus,
        recordCount: statusPayload.unlockedCollections,
        latencyMs,
        error: statusPayload.error,
      };
    })(),
  ]);

  const results: ConnectorActivationOutcome[] = [
    staticOutcome,
    ...settled.map((s, idx) => {
      const keys = [
        'pc-sentinel2',
        'dea-wofs',
        'nasa-firms',
        'open-meteo-ensemble',
        'chirps-prelim',
        'destine-edh',
      ];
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
  ];

  return {
    activatedAt: new Date().toISOString(),
    results,
  };
}
