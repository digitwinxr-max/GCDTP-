import express from 'express';
import compression from 'compression';
import crypto from 'crypto';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { AOI_REGISTRY, getFirstVerifiedAoi } from './src/data/aoiRegistry.ts';
import {
  getBotswanaChirpsAnalytics,
  getNotwaneChirpsPrelimRainfall,
} from './src/utils/chirpsPrelimService.ts';
import {
  clampToApprovedBoundedOsmBbox,
  queryOverpassWithFailover,
} from './src/utils/osmContextService.ts';
import { requireIngestKey, requireOperator, resolveAuthIdentity } from './server/auth.ts';
import { destineAccess, getDestineAccessSnapshot } from './server/destineAccess.ts';
import {
  sendDestineOrInternalError,
  sendDestineRouteError,
} from './server/destineRouteErrors.ts';
import {
  destineRequestManager,
  getDestineManagerMetrics,
  reloadDestineRequestManagerConfig,
} from './server/destineRequestManager.ts';
import {
  activateAllSources,
  queryAssetEoScenes,
} from './server/connectors.ts';
import { getDbAdapter, isPostgresDb } from './server/db.ts';
import { getGeoCatalog } from './server/geoCatalog.ts';
import { getIngestHealthSummary, runIngest, startIngestScheduler } from './server/ingest.ts';
import { computeAssetLinks, syncOsmAssetFootprints } from './server/lineage.ts';
import {
  checkFirmsKeyStatus,
  fetchFirmsDataAvailability,
  FIRMS_ALL_PRODUCTS,
  FIRMS_MAX_DAY_RANGE,
  FIRMS_WMS_LAYERS,
  getFirmsStudyAreas,
  ingestFirmsHotspots,
  normalizeFireConfidence,
  proxyFirmsWmsGetMap,
  resolveFirmsStudyArea,
  sanitizeFirmsError,
  validateFirmsWmsQuery,
} from './server/nasaFirms.ts';
import { runScenarioSimulation } from './server/riskEngine.ts';
import { generateGroundedBriefing } from './server/briefing.ts';
import { runPlatformAudit } from './server/audit.ts';
import {
  checkDestineStatus,
  extractDestineEra5Climate,
  extractDestineEra5Grid,
  getDestineRequestMetrics,
} from './server/destineEdh.ts';
import { discoverDestineCapabilities } from './server/destineRegistry.ts';
import {
  extractCmip6Ensemble,
  extractCmip6Projection,
  getCmip6Catalog,
} from './server/destineCmip6.ts';
import { analyzeCopernicusTerrain } from './server/destineTerrain.ts';
import { runSectorIntelligence } from './server/destineSectors.ts';
import {
  buildAssetIntelligencePayload,
  buildAssetReportCsv,
  buildAssetReportMarkdown,
  buildAssetReportPayload,
  sanitizeReportFilename,
} from './server/assetIntelligence.ts';
import type {
  AoiBoundaryRecord,
  EnsembleDayPoint,
  EnsembleForecastPayload,
  GaboroneNotwaneHydroStatus,
  Model3DAccuracyClass,
  Model3DFormat,
  Model3DRecord,
  OsmContextResponse,
  PolygonLayerId,
  PolygonRiskRecord,
  SectorId,
  Sentinel2SceneMetadata,
  StacSearchStatus,
  WofsAoiId,
  WofsSceneMetadata,
} from './src/types/gcdtp.ts';

dotenv.config({ override: true });
const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath, override: true });
}
// The request manager module is evaluated before this point, so its environment-derived
// configuration is re-read here; defaults and retry policy are unchanged.
reloadDestineRequestManagerConfig();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_UPLOAD_ROOT = path.resolve(process.cwd(), 'data', 'uploads', 'models');
const ALLOWED_MODEL_FORMATS = new Set<Model3DFormat>(['glb', 'gltf', 'ply', 'splat', 'ksplat', 'spz']);
const ALLOWED_ACCURACY_CLASSES = new Set<Model3DAccuracyClass>([
  'survey-grade',
  'approximate',
  'illustrative',
]);
const PC_STAC_SEARCH_URL = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const DEA_STAC_SEARCH_URL = 'https://explorer.digitalearth.africa/stac/search';
const DEA_OWS_URL = 'https://ows.digitalearth.africa/';
const STALE_SCENE_AGE_DAYS = 30;

const OSM_CACHE_TTL_MS = 15 * 60 * 1000;
const OSM_CACHE_MAX_ENTRIES = 30;
const osmContextCache = new Map<string, { expiresAt: number; payload: OsmContextResponse }>();

const ENSEMBLE_CACHE_TTL_MS = 30 * 60 * 1000;
const ensembleCache = new Map<string, { expiresAt: number; payload: EnsembleForecastPayload }>();

const FIRMS_INGEST_WINDOW_MS = 10 * 60 * 1000;
const FIRMS_INGEST_MAX_PER_WINDOW = 15;
const firmsIngestTimestamps: number[] = [];

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  const val = sorted[lo] * (1 - frac) + sorted[hi] * frac;
  return Number(val.toFixed(2));
}

let cachedWofsOwsTimes: { times: Set<string>; latestDate: string | null; fetchedAt: number } | null =
  null;
const OWS_CAP_CACHE_MS = 15 * 60 * 1000;

async function getDeaWofsOwsAvailableDates(): Promise<{
  times: Set<string>;
  latestDate: string | null;
}> {
  if (cachedWofsOwsTimes && Date.now() - cachedWofsOwsTimes.fetchedAt < OWS_CAP_CACHE_MS) {
    return { times: cachedWofsOwsTimes.times, latestDate: cachedWofsOwsTimes.latestDate };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const capRes = await fetch(`${DEA_OWS_URL}?service=WMS&version=1.3.0&request=GetCapabilities`, {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!capRes.ok) {
      throw new Error(`DE Africa OWS GetCapabilities HTTP ${capRes.status}`);
    }
    const xml = await capRes.text();
    const layerIdx = xml.indexOf('<Name>wofs_ls</Name>');
    if (layerIdx < 0) {
      return { times: new Set(), latestDate: null };
    }
    const endIdx = xml.indexOf('</Layer>', layerIdx);
    const layerXml = xml.slice(layerIdx, endIdx > layerIdx ? endIdx : layerIdx + 200000);
    const dimMatch = layerXml.match(/<Dimension name="time"[^>]*>([\s\S]*?)<\/Dimension>/);
    const rawTimes = (dimMatch?.[1] || '')
      .trim()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const times = new Set(rawTimes);
    const latestDate = rawTimes.length > 0 ? rawTimes[rawTimes.length - 1] : null;
    cachedWofsOwsTimes = { times, latestDate, fetchedAt: Date.now() };
    return { times, latestDate };
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

interface StacFeature {
  id: string;
  collection?: string;
  bbox?: number[];
  properties?: {
    datetime?: string;
    'eo:cloud_cover'?: number;
  };
}

function computeBboxCoverageRatio(
  aoiBbox: [number, number, number, number],
  sceneBbox?: number[]
): number {
  if (!sceneBbox || sceneBbox.length < 4) return 0;
  const [aWest, aSouth, aEast, aNorth] = aoiBbox;
  const [sWest, sSouth, sEast, sNorth] = sceneBbox;
  const overlapWidth = Math.max(0, Math.min(aEast, sEast) - Math.max(aWest, sWest));
  const overlapHeight = Math.max(0, Math.min(aNorth, sNorth) - Math.max(aSouth, sSouth));
  const aoiArea = Math.max(1e-9, (aEast - aWest) * (aNorth - aSouth));
  return Math.min(1, Number(((overlapWidth * overlapHeight) / aoiArea).toFixed(3)));
}

function selectBestSentinel2Scene(
  features: StacFeature[],
  aoiBbox: [number, number, number, number]
): Sentinel2SceneMetadata | null {
  const nowMs = Date.now();
  const candidates = features
    .map((item) => {
      const datetime = item.properties?.datetime || '';
      const parsedMs = Date.parse(datetime);
      if (!item.id || !datetime || Number.isNaN(parsedMs)) return null;
      const cloudCover = Number(item.properties?.['eo:cloud_cover'] ?? 100);
      const ageDays = Math.max(0, Number(((nowMs - parsedMs) / 86400000).toFixed(1)));
      const bbox: [number, number, number, number] =
        item.bbox && item.bbox.length >= 4
          ? [item.bbox[0], item.bbox[1], item.bbox[2], item.bbox[3]]
          : aoiBbox;
      const aoiCoverageRatio = computeBboxCoverageRatio(aoiBbox, bbox);
      return {
        id: item.id,
        collection: item.collection || 'sentinel-2-l2a',
        datetime,
        cloudCover: Number(cloudCover.toFixed(2)),
        bbox,
        aoiCoverageRatio,
        stale: ageDays > STALE_SCENE_AGE_DAYS,
        ageDays,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  if (candidates.length === 0) return null;

  const fullCoverage = candidates.filter((c) => (c.aoiCoverageRatio ?? 0) >= 0.5);
  const pool = fullCoverage.length > 0 ? fullCoverage : candidates;

  // Prefer recent scenes with low cloud cover (balanced deterministic ranking)
  pool.sort((a, b) => {
    const scoreA = a.ageDays * 1.2 + a.cloudCover * 0.8;
    const scoreB = b.ageDays * 1.2 + b.cloudCover * 0.8;
    return scoreA - scoreB;
  });

  return pool[0];
}

function resolveSafeModelPath(storedPath: string): string | null {
  const resolved = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(MODEL_UPLOAD_ROOT, storedPath);
  if (resolved === MODEL_UPLOAD_ROOT || !resolved.startsWith(MODEL_UPLOAD_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

function getModelFormatFromFilename(filename: string): Model3DFormat | null {
  const ext = path.extname(filename).toLowerCase().replace(/^\./, '');
  return ALLOWED_MODEL_FORMATS.has(ext as Model3DFormat) ? (ext as Model3DFormat) : null;
}

function sanitizeModelFileStem(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  return base.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'model';
}

function createModelUploadMiddleware() {
  fs.mkdirSync(MODEL_UPLOAD_ROOT, { recursive: true });
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(MODEL_UPLOAD_ROOT, { recursive: true });
      cb(null, MODEL_UPLOAD_ROOT);
    },
    filename: (_req, file, cb) => {
      const fmt = getModelFormatFromFilename(file.originalname) || 'bin';
      const stem = sanitizeModelFileStem(file.originalname);
      cb(null, `${crypto.randomUUID()}-${stem}.${fmt}`);
    },
  });
  return multer({
    storage,
    limits: { fileSize: 250 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const fmt = getModelFormatFromFilename(file.originalname);
      if (!fmt) {
        const err = new Error(
          'Unsupported 3D model extension. Allowed: .glb, .gltf, .ply, .splat, .ksplat, .spz'
        ) as Error & { statusCode?: number };
        err.statusCode = 415;
        cb(err);
        return;
      }
      cb(null, true);
    },
  });
}

async function startServer() {
  const app = express();
  const uploadModelMiddleware = createModelUploadMiddleware();
  app.set('etag', 'weak');
  app.use(compression());
  app.use(express.json());
  app.use(
    [
      '/api/overview',
      '/api/polygons',
      '/api/sources',
      '/api/footprints',
      '/api/models',
      '/api/firms',
      '/api/destine',
      '/api/assets',
    ],
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-cache');
      next();
    }
  );

  app.get('/api/me', (req, res) => {
    res.json(resolveAuthIdentity(req));
  });

  app.post('/api/pc/sentinel2-search', async (req, res) => {
    const {
      aoiId,
      maxCloudCover = 25,
      lookbackDays = 60,
    } = (req.body ?? {}) as {
      aoiId?: string;
      maxCloudCover?: number;
      lookbackDays?: number;
    };

    const aoi: AoiBoundaryRecord | undefined = aoiId
      ? AOI_REGISTRY.find((entry) => entry.id === aoiId)
      : getFirstVerifiedAoi();

    if (!aoi || aoi.verificationStatus !== 'verified' || !aoi.geometry || !aoi.bbox) {
      return res.status(400).json({
        status: 'no-scene' satisfies StacSearchStatus,
        aoiId: aoiId ?? null,
        scene: null,
        message: aoi?.neededBoundarySource
          ? `AOI "${aoi.name}" is unconfigured. Required boundary: ${aoi.neededBoundarySource}`
          : 'No verified GeoJSON polygon AOI is configured for STAC search.',
      });
    }

    const clampedLookback = Math.min(180, Math.max(7, Number(lookbackDays) || 60));
    const clampedCloud = Math.min(100, Math.max(0, Number(maxCloudCover) || 25));
    const endDate = new Date();
    const startDate = new Date(endDate.getTime() - clampedLookback * 86400000);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    const s2StartMs = Date.now();
    const db = getDbAdapter();

    try {
      const stacRes = await fetch(PC_STAC_SEARCH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/geo+json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          collections: ['sentinel-2-l2a'],
          intersects: aoi.geometry,
          datetime: `${startDate.toISOString()}/${endDate.toISOString()}`,
          query: {
            'eo:cloud_cover': { lte: clampedCloud },
          },
          sortby: [{ field: 'properties.datetime', direction: 'desc' }],
          limit: 12,
        }),
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - s2StartMs;

      if (stacRes.status === 429) {
        const retryAfter = stacRes.headers.get('retry-after');
        await db.updateDataSourceState('pc-sentinel2', {
          status: 'error',
          lastError: 'HTTP 429 rate limited',
          latencyMs,
        });
        return res.status(429).json({
          status: 'throttled' satisfies StacSearchStatus,
          aoiId: aoi.id,
          scene: null,
          message: retryAfter
            ? `Planetary Computer STAC API rate limited (HTTP 429). Retry after ${retryAfter}s.`
            : 'Planetary Computer STAC API rate limited (HTTP 429). Please retry shortly.',
        });
      }

      if (!stacRes.ok) {
        await db.updateDataSourceState('pc-sentinel2', {
          status: 'error',
          lastError: `HTTP ${stacRes.status}`,
          latencyMs,
        });
        return res.status(502).json({
          status: 'network-error' satisfies StacSearchStatus,
          aoiId: aoi.id,
          scene: null,
          message: `Planetary Computer STAC API returned HTTP ${stacRes.status}.`,
        });
      }

      const payload = (await stacRes.json()) as { features?: StacFeature[] };
      const features = Array.isArray(payload.features) ? payload.features : [];
      const selected = selectBestSentinel2Scene(features, aoi.bbox);

      await db.updateDataSourceState('pc-sentinel2', {
        status: selected?.stale ? 'stale' : 'live',
        lastSyncAt: new Date().toISOString(),
        lastError: null,
        recordCount: features.length,
        latencyMs,
      });

      if (!selected) {
        return res.json({
          status: 'no-scene' satisfies StacSearchStatus,
          aoiId: aoi.id,
          scene: null,
          candidateCount: 0,
          message: `No Sentinel-2 L2A scenes found for ${aoi.name} within the past ${clampedLookback} days at <=${clampedCloud}% cloud cover.`,
        });
      }

      if (aoi.assetId) {
        await db.updateAssetLatestScenes(aoi.assetId, { latestS2SceneId: selected.id });
      }

      const status: StacSearchStatus = selected.stale ? 'stale' : 'ok';
      return res.json({
        status,
        aoiId: aoi.id,
        scene: selected,
        candidateCount: features.length,
        message: selected.stale
          ? `Latest matching Sentinel-2 L2A scene is ${selected.ageDays} days old (> ${STALE_SCENE_AGE_DAYS}d threshold).`
          : `Selected ${selected.id} (${selected.cloudCover}% cloud cover).`,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const latencyMs = Date.now() - s2StartMs;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const errMsg = isAbort
        ? 'Planetary Computer STAC request timed out after 12s.'
        : err instanceof Error
        ? `Planetary Computer STAC network error: ${err.message}`
        : 'Planetary Computer STAC network error.';
      await db.updateDataSourceState('pc-sentinel2', {
        status: 'error',
        lastError: errMsg,
        latencyMs,
      });
      return res.status(504).json({
        status: 'network-error' satisfies StacSearchStatus,
        aoiId: aoi.id,
        scene: null,
        message: errMsg,
      });
    }
  });

  app.post('/api/hydro/gaborone-notwane', async (req, res) => {
    const requestedAoiId = (req.body as { wofsAoiId?: string } | undefined)?.wofsAoiId;
    const wofsAoiId: WofsAoiId =
      requestedAoiId === 'hydrosheds-notwane-catchment'
        ? 'hydrosheds-notwane-catchment'
        : 'dea-wb-ked7m5wwuf';
    const targetAoi =
      AOI_REGISTRY.find((entry) => entry.id === wofsAoiId && entry.geometry && entry.bbox) ??
      AOI_REGISTRY.find((entry) => entry.id === 'dea-wb-ked7m5wwuf')!;

    const nowMs = Date.now();
    const hydroStartMs = Date.now();
    const db = getDbAdapter();
    const chirpsPromise = getNotwaneChirpsPrelimRainfall();
    let wofsResult: GaboroneNotwaneHydroStatus['wofs'] = {
      aoiId: wofsAoiId,
      aoiName: targetAoi.name,
      status: 'no-scene',
      message: `No Digital Earth Africa WOfS (wofs_ls) scene queried yet for ${targetAoi.name}.`,
      latestStacScene: null,
      renderableWmsScene: null,
      wmsGetMapTemplate: null,
      wmsTimeLagNote: null,
      coverageNote: null,
      legendUrl: 'https://ows.digitalearth.africa/legend/wofs_ls/observations/legend.png',
      attribution: 'Digital Earth Africa Water Observations from Space (wofs_ls)',
    };

    try {
      const owsDates = await getDeaWofsOwsAvailableDates().catch(() => ({
        times: new Set<string>(),
        latestDate: null,
      }));
      const owsTimes = owsDates.times;
      const owsLatest = owsDates.latestDate;

      const stacQuery = async (body: Record<string, unknown>) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
          const r = await fetch(DEA_STAC_SEARCH_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(body),
          });
          if (!r.ok) {
            throw new Error(`DE Africa STAC returned HTTP ${r.status}.`);
          }
          return (await r.json()) as {
            features?: Array<{
              id: string;
              collection?: string;
              bbox?: number[];
              properties?: {
                datetime?: string;
                title?: string;
                platform?: string;
                'eo:cloud_cover'?: number;
              };
            }>;
          };
        } finally {
          clearTimeout(timeout);
        }
      };

      const stacPromises: Promise<{
        features?: Array<{
          id: string;
          collection?: string;
          bbox?: number[];
          properties?: {
            datetime?: string;
            title?: string;
            platform?: string;
            'eo:cloud_cover'?: number;
          };
        }>;
      }>[] = [
        stacQuery({
          collections: ['wofs_ls'],
          intersects: targetAoi.geometry,
          sortby: [{ field: 'properties.datetime', direction: 'desc' }],
          limit: 8,
        }),
      ];

      if (owsLatest) {
        stacPromises.push(
          stacQuery({
            collections: ['wofs_ls'],
            intersects: targetAoi.geometry,
            datetime: `2025-01-01T00:00:00Z/${owsLatest}T23:59:59Z`,
            sortby: [{ field: 'properties.datetime', direction: 'desc' }],
            limit: 24,
          })
        );
      }

      const [latestPayload, indexedPayload] = await Promise.all(stacPromises);

      const mapFeatures = (
        feats: NonNullable<typeof latestPayload.features>
      ): WofsSceneMetadata[] =>
        feats
          .map((f): WofsSceneMetadata | null => {
            const dt = f.properties?.datetime || '';
            const ms = Date.parse(dt);
            if (!f.id || !dt || Number.isNaN(ms)) return null;
            const date = dt.slice(0, 10);
            const ageDays = Math.max(0, Number(((nowMs - ms) / 86400000).toFixed(1)));
            const coverage = targetAoi.bbox
              ? computeBboxCoverageRatio(targetAoi.bbox, f.bbox)
              : 1;
            return {
              id: f.id,
              title: f.properties?.title || f.id,
              collection: f.collection || 'wofs_ls',
              datetime: dt,
              date,
              platform: f.properties?.platform || 'landsat',
              cloudCover: Number((f.properties?.['eo:cloud_cover'] ?? 100).toFixed(1)),
              wmsIndexed: owsTimes.has(date),
              ageDays,
              aoiCoveragePct: Math.round(coverage * 100),
            };
          })
          .filter((item): item is WofsSceneMetadata => item !== null);

      const latestMapped = mapFeatures(latestPayload.features || []);
      const indexedMapped = mapFeatures(indexedPayload?.features || latestPayload.features || []);

      const latestPrimaryPool = latestMapped.filter((m) => (m.aoiCoveragePct ?? 0) >= 40);
      const latestStacScene =
        (latestPrimaryPool.length > 0 ? latestPrimaryPool : latestMapped)[0] ?? null;

      const wmsCandidates = indexedMapped.filter((m) => m.wmsIndexed);
      const fullCovCandidates = wmsCandidates.filter((m) => (m.aoiCoveragePct ?? 0) >= 45);
      const wmsPool = fullCovCandidates.length > 0 ? fullCovCandidates : wmsCandidates;
      const renderableWmsScene =
        wmsPool.find((m) => m.cloudCover <= 35) ?? wmsPool[0] ?? null;

      if (renderableWmsScene) {
        const wmsGetMapTemplate = `${DEA_OWS_URL}?service=WMS&version=1.3.0&request=GetMap&layers=wofs_ls&styles=observations&crs=EPSG:3857&bbox={bbox3857}&width=256&height=256&format=image/png&transparent=true&time=${encodeURIComponent(
          renderableWmsScene.date
        )}`;
        const wmsTimeLagNote =
          latestStacScene && latestStacScene.date !== renderableWmsScene.date
            ? `Latest STAC pass is ${latestStacScene.date} (${latestStacScene.cloudCover}% cloud); DE Africa OWS WMS map service is indexed through ${
                owsLatest || renderableWmsScene.date
              }, so map tiles show ${renderableWmsScene.date} (${renderableWmsScene.cloudCover}% cloud).`
            : null;
        const covPct = renderableWmsScene.aoiCoveragePct ?? 100;
        const coverageNote =
          covPct < 98
            ? `Primary STAC scene (${renderableWmsScene.title}) covers ~${covPct}% of the ${targetAoi.name} bounding box; OWS WMS composites all same-date wofs_ls passes available on ${renderableWmsScene.date}.`
            : null;

        wofsResult = {
          ...wofsResult,
          status: 'ok',
          message: `Observed surface water pass ${renderableWmsScene.date} (${renderableWmsScene.cloudCover}% scene cloud cover) clipped to ${targetAoi.name}.`,
          latestStacScene,
          renderableWmsScene,
          wmsGetMapTemplate,
          wmsTimeLagNote,
          coverageNote,
        };
      } else if (latestStacScene) {
        wofsResult = {
          ...wofsResult,
          status: 'no-scene',
          message: `Latest STAC pass (${latestStacScene.date}) is not yet indexed in DE Africa OWS WMS tiles (indexed through ${
            owsLatest || 'unknown'
          }).`,
          latestStacScene,
        };
      } else {
        wofsResult = {
          ...wofsResult,
          status: 'no-scene',
          message: `No DE Africa WOfS (wofs_ls) scenes returned for ${targetAoi.name}.`,
        };
      }
    } catch (err) {
      wofsResult = {
        ...wofsResult,
        status: 'network-error',
        message: err instanceof Error ? err.message : 'DE Africa WOfS lookup failed.',
      };
    }

    const chirpsRamp = await chirpsPromise;
    const hydroFetchedAt = new Date().toISOString();
    const hydroLatencyMs = Date.now() - hydroStartMs;

    await db.updateDataSourceState('dea-wofs', {
      status: wofsResult.status === 'ok' ? 'live' : wofsResult.status === 'network-error' ? 'error' : 'live',
      lastSyncAt: hydroFetchedAt,
      lastError: wofsResult.status === 'network-error' ? wofsResult.message : null,
      recordCount: wofsResult.renderableWmsScene ? 1 : 0,
      latencyMs: hydroLatencyMs,
    });
    if (wofsResult.renderableWmsScene && targetAoi.assetId) {
      await db.updateAssetLatestScenes(targetAoi.assetId, {
        latestWofsSceneId: wofsResult.renderableWmsScene.id,
      });
    }
    await db.updateDataSourceState('chirps-prelim', {
      status: chirpsRamp.status === 'ok' ? 'live' : chirpsRamp.status === 'stale' ? 'stale' : 'unavailable',
      lastSyncAt: chirpsRamp.retrievedAt,
      lastError: chirpsRamp.status === 'unavailable' ? chirpsRamp.reason : null,
      recordCount: chirpsRamp.cells?.length ?? 0,
      latencyMs: hydroLatencyMs,
    });

    const responsePayload: GaboroneNotwaneHydroStatus = {
      fetchedAt: hydroFetchedAt,
      wofs: wofsResult,
      chirpsRamp,
      floodForecast: {
        status: 'unavailable',
        badge: 'Not configured',
        reason: 'Use Open-Meteo GloFAS Flood API discharge telemetry for regional hydrological status.',
        gaugeCount: 0,
        provider: 'Open-Meteo GloFAS',
      },
      exposure: {
        status: 'not-assessed',
        label: 'Not yet assessed',
        reason:
          'Adjacent-area exposure (roads, buildings, settlements, population) requires both a verified observed/forecast flood inundation polygon and an attributed exposure dataset.',
      },
    };

    return res.json(responsePayload);
  });

  app.get('/api/chirps/rainfall', async (req, res) => {
    const db = getDbAdapter();
    await db.init();
    const assets = await db.listAssets();
    const assetId = typeof req.query.assetId === 'string' ? req.query.assetId : undefined;
    const days = typeof req.query.days === 'string' ? Number(req.query.days) : 14;
    const months = typeof req.query.months === 'string' ? Number(req.query.months) : 12;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const t0 = Date.now();
    const payload = await getBotswanaChirpsAnalytics(assets, {
      assetId,
      days: Number.isFinite(days) ? days : 14,
      months: Number.isFinite(months) ? months : 12,
      forceRefresh,
    });
    const latencyMs = Date.now() - t0;

    await db.updateDataSourceState('chirps-prelim', {
      status: payload.status === 'ok' ? 'live' : payload.status === 'stale' ? 'stale' : 'unavailable',
      lastSyncAt: payload.retrievedAt,
      lastError: payload.status === 'unavailable' ? payload.error ?? 'Unavailable' : null,
      recordCount: payload.regionalCells.length,
      latencyMs,
    });

    const statusCode = payload.status === 'unavailable' ? 502 : 200;
    return res.status(statusCode).json(payload);
  });

  app.post('/api/osm/context', async (req, res) => {
    const rawBbox = (req.body as { bbox?: unknown } | undefined)?.bbox;
    const validation = clampToApprovedBoundedOsmBbox(rawBbox);

    if (validation.rejected) {
      return res.status(400).json({
        status: 'error',
        message: validation.rejectReason,
        retrievedAt: new Date().toISOString(),
        cached: false,
        queriedBbox: validation.bbox,
        queriedAreaKm2: 0,
        clampedToLocalWindow: false,
        clampedToApprovedArea: false,
        truncated: false,
        attribution: '© OpenStreetMap contributors',
        licenseName: 'ODbL',
        licenseUrl: 'https://www.openstreetmap.org/copyright',
        counts: { roads: 0, buildings: 0, facilities: 0 },
        roads: [],
        buildings: [],
        facilities: [],
      } satisfies OsmContextResponse);
    }

    const { bbox, clampedToLocalWindow, clampedToApprovedArea, areaKm2 } = validation;
    const cacheKey = bbox.map((n) => n.toFixed(3)).join(',');

    const cached = osmContextCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({
        ...cached.payload,
        cached: true,
        clampedToLocalWindow,
        clampedToApprovedArea,
      } satisfies OsmContextResponse);
    }

    const osmStartMs = Date.now();
    const { httpStatus, payload } = await queryOverpassWithFailover({
      bbox,
      areaKm2,
      clampedToLocalWindow,
      clampedToApprovedArea,
    });
    const osmLatencyMs = Date.now() - osmStartMs;

    if (httpStatus === 200 && (payload.status === 'ok' || payload.status === 'empty')) {
      if (osmContextCache.size >= OSM_CACHE_MAX_ENTRIES) {
        const oldestKey = osmContextCache.keys().next().value;
        if (oldestKey) osmContextCache.delete(oldestKey);
      }
      osmContextCache.set(cacheKey, { expiresAt: Date.now() + OSM_CACHE_TTL_MS, payload });
      await getDbAdapter().updateDataSourceState('osm-overpass', {
        status: 'live',
        lastSyncAt: payload.retrievedAt,
        lastError: null,
        recordCount: payload.counts.roads + payload.counts.buildings + payload.counts.facilities,
        latencyMs: osmLatencyMs,
      });
    } else {
      await getDbAdapter().updateDataSourceState('osm-overpass', {
        status: 'error',
        lastError: payload.message,
        latencyMs: osmLatencyMs,
      });
    }

    return res.status(httpStatus).json(payload);
  });

  // Open-Meteo 40-Member Ensemble Forecast Spread (P10 / P50 / P90)
  app.get('/api/ensemble', async (req, res) => {
    const assets = await getDbAdapter().listAssets();
    const requestedId = typeof req.query.assetId === 'string' ? req.query.assetId : assets[0]?.id;
    const asset = assets.find((a) => a.id === requestedId);
    if (!asset) {
      return res.status(404).json({ error: `Asset "${requestedId}" not found.`, unavailable: true });
    }

    const cached = ensembleCache.get(asset.id);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json(cached.payload);
    }

    const ensStartMs = Date.now();
    const db = getDbAdapter();
    const url = `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${asset.lat}&longitude=${asset.lon}&models=ecmwf_ifs025&daily=precipitation_sum,temperature_2m_max&forecast_days=7&timezone=Africa%2FGaborone`;

    let lastStatus: number | null = null;
    let lastErrorMsg = 'Open-Meteo Ensemble API unreachable.';
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 15000);
      try {
        const upstream = await fetch(url, { signal: controller.signal });
        clearTimeout(tid);
        const latencyMs = Date.now() - ensStartMs;
        if (!upstream.ok) {
          lastStatus = upstream.status;
          lastErrorMsg = `Open-Meteo Ensemble API returned HTTP ${upstream.status}.`;
          if ((upstream.status === 429 || upstream.status >= 500) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          break;
        }
        const raw = (await upstream.json()) as {
          daily?: Record<string, unknown>;
        };
        const daily = raw.daily || {};
        const dates = Array.isArray(daily.time) ? (daily.time as string[]) : [];
        const precipKeys = Object.keys(daily).filter(
          (k) => k === 'precipitation_sum' || k.startsWith('precipitation_sum_member')
        );
        const tempKeys = Object.keys(daily).filter(
          (k) => k === 'temperature_2m_max' || k.startsWith('temperature_2m_max_member')
        );

        const days: EnsembleDayPoint[] = dates.map((date, idx) => {
          const precipVals = precipKeys
            .map((k) => Number((daily[k] as Array<number | null> | undefined)?.[idx]))
            .filter((v) => Number.isFinite(v))
            .sort((a, b) => a - b);
          const tempVals = tempKeys
            .map((k) => Number((daily[k] as Array<number | null> | undefined)?.[idx]))
            .filter((v) => Number.isFinite(v))
            .sort((a, b) => a - b);

          return {
            date,
            precipP10: percentileSorted(precipVals, 0.1),
            precipP50: percentileSorted(precipVals, 0.5),
            precipP90: percentileSorted(precipVals, 0.9),
            tempMaxP10: percentileSorted(tempVals, 0.1),
            tempMaxP50: percentileSorted(tempVals, 0.5),
            tempMaxP90: percentileSorted(tempVals, 0.9),
          };
        });

        const fetchedAt = new Date().toISOString();
        const payload: EnsembleForecastPayload = {
          assetId: asset.id,
          lat: asset.lat,
          lon: asset.lon,
          source: `open-meteo-ensemble-${Math.max(1, precipKeys.length)}m`,
          fetchedAt,
          days,
        };
        ensembleCache.set(asset.id, { expiresAt: Date.now() + ENSEMBLE_CACHE_TTL_MS, payload });
        await db.updateDataSourceState('open-meteo-ensemble', {
          status: 'live',
          lastSyncAt: fetchedAt,
          lastError: null,
          recordCount: days.length,
          latencyMs,
        });
        return res.json(payload);
      } catch (err) {
        clearTimeout(tid);
        lastErrorMsg = err instanceof Error ? err.message : 'Open-Meteo Ensemble API unreachable.';
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
      }
    }

    if (cached?.payload) {
      return res.json(cached.payload);
    }

    await db.updateDataSourceState('open-meteo-ensemble', {
      status: 'error',
      lastError: lastStatus ? `HTTP ${lastStatus}` : lastErrorMsg,
      latencyMs: Date.now() - ensStartMs,
    });
    return res.status(502).json({
      error: lastErrorMsg,
      unavailable: true,
    });
  });

  app.get('/api/health', async (_req, res) => {
    const db = getDbAdapter();
    const { assetCount, observationCount } = await db.getHealthCounts();
    const ingestSummary = await getIngestHealthSummary();
    res.json({
      ok: true,
      db: isPostgresDb() ? 'postgres' : 'sqlite',
      assetCount,
      observationCount,
      ingest: ingestSummary,
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/overview', async (_req, res) => {
    res.json(await getDbAdapter().getOverviewPayload());
  });

  app.get('/api/sources', async (_req, res) => {
    const sources = await getDbAdapter().listDataSources();
    res.json({ sources, fetchedAt: new Date().toISOString() });
  });

  app.get('/api/lineage/:assetId', async (req, res) => {
    const db = getDbAdapter();
    const assetId = req.params.assetId;
    const assets = await db.listAssets();
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) {
      return res.status(404).json({ error: `Asset "${assetId}" not found.` });
    }
    let link = await db.getAssetLink(assetId);
    if (!link) {
      const links = await computeAssetLinks(assets);
      link = links.find((l) => l.assetId === assetId) ?? null;
    }
    const footprint = await db.getAssetFootprint(assetId);
    const boundaryRecord =
      AOI_REGISTRY.find((a) => a.id === link?.aoiId || a.assetId === assetId) ?? null;
    const dataSources = await db.listDataSources();
    const assetSources = dataSources.filter((s) => s.feedsAssets.includes(assetId));
    return res.json({
      asset,
      link,
      footprint,
      boundaryRecord: boundaryRecord
        ? {
            id: boundaryRecord.id,
            name: boundaryRecord.name,
            placeType: boundaryRecord.placeType,
            source: boundaryRecord.source,
            license: boundaryRecord.license,
            verificationStatus: boundaryRecord.verificationStatus,
            bbox: boundaryRecord.bbox ?? null,
            neededBoundarySource: boundaryRecord.neededBoundarySource ?? null,
          }
        : null,
      sources: assetSources,
    });
  });

  app.post('/api/lineage/:assetId/query-eo', async (req, res) => {
    const db = getDbAdapter();
    const assetId = req.params.assetId;
    const assets = await db.listAssets();
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) {
      return res.status(404).json({ error: `Asset "${assetId}" not found.` });
    }
    const queryResult = await queryAssetEoScenes(assetId);
    const [link, footprint, dataSources, overview] = await Promise.all([
      db.getAssetLink(assetId),
      db.getAssetFootprint(assetId),
      db.listDataSources(),
      db.getOverviewPayload(),
    ]);
    const boundaryRecord =
      AOI_REGISTRY.find((a) => a.id === link?.aoiId || a.assetId === assetId) ?? null;
    const assetSources = dataSources.filter((s) => s.feedsAssets.includes(assetId));

    return res.json({
      ok: true,
      queryResult,
      asset,
      link,
      footprint,
      boundaryRecord: boundaryRecord
        ? {
            id: boundaryRecord.id,
            name: boundaryRecord.name,
            placeType: boundaryRecord.placeType,
            source: boundaryRecord.source,
            license: boundaryRecord.license,
            verificationStatus: boundaryRecord.verificationStatus,
            bbox: boundaryRecord.bbox ?? null,
            neededBoundarySource: boundaryRecord.neededBoundarySource ?? null,
          }
        : null,
      sources: assetSources,
      overview,
    });
  });

  app.get('/api/footprints', async (_req, res) => {
    const db = getDbAdapter();
    const [assets, footprints] = await Promise.all([db.listAssets(), db.listAssetFootprints()]);
    const assetById = new Map(assets.map((a) => [a.id, a]));
    const features = footprints.map((fp) => {
      const asset = assetById.get(fp.assetId);
      return {
        type: 'Feature' as const,
        properties: {
          polygonId: fp.assetId,
          assetId: fp.assetId,
          name: asset ? `${asset.name} (${fp.osmId})` : fp.assetId,
          source: fp.source === 'osm' ? 'OpenStreetMap Overpass (ODbL · unofficial)' : fp.source,
          osmId: fp.osmId,
          aoiStatus: 'osm-unofficial',
          fetchedAt: fp.fetchedAt,
        },
        geometry: fp.geometry,
      };
    });
    res.json({ type: 'FeatureCollection', features });
  });

  app.post('/api/footprints/sync', async (req, res) => {
    const body = (req.body ?? {}) as { force?: boolean; assetIds?: string[] };
    const result = await syncOsmAssetFootprints({
      force: Boolean(body.force),
      assetIds: Array.isArray(body.assetIds) ? body.assetIds : undefined,
    });
    const footprints = await getDbAdapter().listAssetFootprints();
    res.json({ ...result, count: footprints.length, footprints });
  });

  app.post('/api/connectors/activate', async (_req, res) => {
    const activation = await activateAllSources();
    const db = getDbAdapter();
    const [sources, overview] = await Promise.all([db.listDataSources(), db.getOverviewPayload()]);
    res.json({ ok: true, ...activation, sources, overview });
  });

  app.get('/api/firms/status', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const db = getDbAdapter();
      await db.init();
      const [keyStatus, dataAvailability, sources, hotspots] = await Promise.all([
        checkFirmsKeyStatus({ forceRefresh }),
        fetchFirmsDataAvailability({ forceRefresh }),
        db.listDataSources(),
        db.listFireHotspots(),
      ]);
      const connector = sources.find((s) => s.key === 'nasa-firms') ?? null;
      res.json({
        keyStatus,
        connector,
        studyAreas: getFirmsStudyAreas(),
        products: FIRMS_ALL_PRODUCTS,
        dataAvailability,
        wmsLayers: FIRMS_WMS_LAYERS,
        maxDayRange: FIRMS_MAX_DAY_RANGE,
        storedCount: hotspots.length,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ error: sanitizeFirmsError(err) });
    }
  });

  // Operational view of the DestinE scheduler: queue depth by class, rate limits and
  // cooldowns. Read-only and cheap, so it can be polled while an extraction runs.
  app.get('/api/destine/diagnostics', requireOperator, async (_req, res) => {
    const metrics = getDestineManagerMetrics();
    const hosts = Object.keys(metrics.byHost);
    res.json({
      checkedAt: new Date().toISOString(),
      config: destineRequestManager.getConfig(),
      manager: metrics,
      cooldowns: Object.fromEntries(
        hosts.map((host) => [host, destineRequestManager.hostCooldownRemainingMs(host)])
      ),
      access: getDestineAccessSnapshot(),
      requestMetrics: getDestineRequestMetrics(),
    });
  });

  app.get('/api/destine/status', ...destineAccess('status'), async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const db = getDbAdapter();
      await db.init();
      const statusPayload = await checkDestineStatus({ forceRefresh });
      const sources = await db.listDataSources();
      const connector = sources.find((s) => s.key === 'destine-edh') ?? null;
      res.json({
        ...statusPayload,
        connector,
      });
    } catch (err) {
      // This route also reads the database, so an unexpected failure here is an internal
      // error rather than a bad gateway.
      return sendDestineOrInternalError(res, err);
    }
  });

  app.get('/api/destine/climate', ...destineAccess('climate'), async (req, res) => {
    try {
      const latParam = typeof req.query.lat === 'string' ? Number(req.query.lat) : NaN;
      const lonParam = typeof req.query.lon === 'string' ? Number(req.query.lon) : NaN;
      const customName =
        typeof req.query.name === 'string' && req.query.name.trim()
          ? req.query.name.trim().slice(0, 80)
          : null;

      if (
        Number.isFinite(latParam) &&
        Number.isFinite(lonParam) &&
        latParam >= -90 &&
        latParam <= 90 &&
        lonParam >= -180 &&
        lonParam <= 180
      ) {
        const cellId =
          typeof req.query.cellId === 'string' && req.query.cellId.trim()
            ? req.query.cellId.trim()
            : `GRID_${latParam.toFixed(1)}_${lonParam.toFixed(1)}`;
        const climate = await extractDestineEra5Climate({
          assetId: cellId,
          assetName: customName || `DestinE Grid (${latParam.toFixed(2)}°, ${lonParam.toFixed(2)}°)`,
          lat: latParam,
          lon: lonParam,
        });
        return res.json(climate);
      }

      const db = getDbAdapter();
      await db.init();
      const assets = await db.listAssets();
      const requestedId =
        typeof req.query.assetId === 'string' && req.query.assetId.trim()
          ? req.query.assetId.trim()
          : 'WAT-002';
      const asset = assets.find((a) => a.id === requestedId) ?? assets[0];
      if (!asset) {
        return res.status(404).json({ error: 'No twin assets available.' });
      }
      const climate = await extractDestineEra5Climate({
        assetId: asset.id,
        assetName: asset.name,
        lat: asset.lat,
        lon: asset.lon,
      });
      return res.json(climate);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/grid', ...destineAccess('grid'), async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const grid = await extractDestineEra5Grid({ forceRefresh });
      return res.json(grid);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/capabilities', ...destineAccess('capabilities'), async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const payload = await discoverDestineCapabilities({ forceRefresh });
      return res.json(payload);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/cmip6/catalog', ...destineAccess('catalog'), async (_req, res) => {
    try {
      const catalog = await getCmip6Catalog();
      return res.json(catalog);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/cmip6/extract', ...destineAccess('cmip6-extract'), async (req, res) => {
    try {
      const db = getDbAdapter();
      await db.init();
      const assets = await db.listAssets();
      const requestedId =
        typeof req.query.assetId === 'string' && req.query.assetId.trim()
          ? req.query.assetId.trim()
          : 'WAT-002';
      const asset = assets.find((a) => a.id === requestedId) ?? assets[0];
      const latParam = typeof req.query.lat === 'string' ? Number(req.query.lat) : NaN;
      const lonParam = typeof req.query.lon === 'string' ? Number(req.query.lon) : NaN;
      const hasCoords =
        Number.isFinite(latParam) &&
        Number.isFinite(lonParam) &&
        latParam >= -85 &&
        latParam <= 85 &&
        lonParam >= -180 &&
        lonParam <= 180;

      if (!hasCoords && !asset) {
        return res.status(404).json({ error: 'No asset or valid coordinates provided.' });
      }

      const modelId =
        typeof req.query.model === 'string' && req.query.model.trim()
          ? req.query.model.trim()
          : 'EC-Earth3-CC';
      const ssp =
        typeof req.query.ssp === 'string' && /^ssp\d{3}$/i.test(req.query.ssp.trim())
          ? req.query.ssp.trim().toLowerCase()
          : 'ssp245';

      const payload = await extractCmip6Projection({
        modelId,
        ssp,
        targetId: hasCoords ? `COORD_${latParam.toFixed(2)}_${lonParam.toFixed(2)}` : asset!.id,
        targetName: hasCoords ? `Custom (${latParam.toFixed(2)}°, ${lonParam.toFixed(2)}°)` : asset!.name,
        lat: hasCoords ? latParam : asset!.lat,
        lon: hasCoords ? lonParam : asset!.lon,
      });
      return res.json(payload);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/cmip6/ensemble', ...destineAccess('cmip6-ensemble'), async (req, res) => {
    try {
      const db = getDbAdapter();
      await db.init();
      const assets = await db.listAssets();
      const requestedId =
        typeof req.query.assetId === 'string' && req.query.assetId.trim()
          ? req.query.assetId.trim()
          : 'WAT-002';
      const asset = assets.find((a) => a.id === requestedId) ?? assets[0];
      if (!asset) {
        return res.status(404).json({ error: 'No asset available for CMIP6 ensemble.' });
      }
      const ssp =
        typeof req.query.ssp === 'string' && /^ssp\d{3}$/i.test(req.query.ssp.trim())
          ? req.query.ssp.trim().toLowerCase()
          : 'ssp245';
      const payload = await extractCmip6Ensemble({
        ssp,
        targetId: asset.id,
        targetName: asset.name,
        lat: asset.lat,
        lon: asset.lon,
      });
      return res.json(payload);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/terrain', ...destineAccess('terrain'), async (req, res) => {
    try {
      const db = getDbAdapter();
      await db.init();
      const assets = await db.listAssets();
      const requestedId =
        typeof req.query.assetId === 'string' && req.query.assetId.trim()
          ? req.query.assetId.trim()
          : 'MIN-006';
      const asset = assets.find((a) => a.id === requestedId) ?? assets[0];
      const latParam = typeof req.query.lat === 'string' ? Number(req.query.lat) : NaN;
      const lonParam = typeof req.query.lon === 'string' ? Number(req.query.lon) : NaN;
      const hasCoords =
        Number.isFinite(latParam) &&
        Number.isFinite(lonParam) &&
        latParam >= -85 &&
        latParam <= 85 &&
        lonParam >= -180 &&
        lonParam <= 180;

      if (!hasCoords && !asset) {
        return res.status(404).json({ error: 'No asset or valid coordinates available.' });
      }
      const payload = await analyzeCopernicusTerrain({
        targetId: hasCoords ? `COORD_${latParam.toFixed(2)}_${lonParam.toFixed(2)}` : asset!.id,
        targetName: hasCoords ? `Custom (${latParam.toFixed(2)}°, ${lonParam.toFixed(2)}°)` : asset!.name,
        lat: hasCoords ? latParam : asset!.lat,
        lon: hasCoords ? lonParam : asset!.lon,
      });
      return res.json(payload);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/destine/sector/:sector', ...destineAccess('sector'), async (req, res) => {
    try {
      const rawSector = String(req.params.sector || '').toLowerCase();
      if (!['mining', 'agriculture', 'energy', 'water'].includes(rawSector)) {
        return res.status(400).json({ error: `Unsupported sector '${rawSector}'.` });
      }
      const sector = rawSector as SectorId;
      const assetId =
        typeof req.query.assetId === 'string' && req.query.assetId.trim()
          ? req.query.assetId.trim()
          : undefined;
      const modelId =
        typeof req.query.model === 'string' && req.query.model.trim()
          ? req.query.model.trim()
          : 'EC-Earth3-CC';
      const ssp =
        typeof req.query.ssp === 'string' && /^ssp\d{3}$/i.test(req.query.ssp.trim())
          ? req.query.ssp.trim().toLowerCase()
          : 'ssp245';
      const includeEnsemble = req.query.ensemble !== '0';

      const payload = await runSectorIntelligence({
        sector,
        assetId,
        modelId,
        ssp,
        includeEnsemble,
      });
      return res.json(payload);
    } catch (err) {
      return sendDestineRouteError(res, err);
    }
  });

  app.get('/api/firms/wms', async (req, res) => {
    try {
      const validated = validateFirmsWmsQuery(req.query as Record<string, unknown>);
      if (validated.ok === false) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const result = await proxyFirmsWmsGetMap(validated.params);
      if (result.ok === false) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('X-Firms-Wms-Cache', result.cached ? 'HIT' : 'MISS');
      res.status(200).send(result.buffer);
    } catch (err) {
      res.status(502).json({ error: sanitizeFirmsError(err) });
    }
  });

  app.get('/api/firms/hotspots', async (req, res) => {
    try {
      const db = getDbAdapter();
      await db.init();
      const all = await db.listFireHotspots();

      const hoursRaw = typeof req.query.hours === 'string' ? Number(req.query.hours) : NaN;
      const daysRaw = typeof req.query.days === 'string' ? Number(req.query.days) : NaN;
      const sinceRaw = typeof req.query.since === 'string' ? req.query.since.trim() : '';
      const sourceFilter = typeof req.query.source === 'string' ? req.query.source.trim() : '';
      const satelliteFilter =
        typeof req.query.satellite === 'string' ? req.query.satellite.trim().toLowerCase() : '';
      const confFilter =
        typeof req.query.confidence === 'string' ? req.query.confidence.trim().toLowerCase() : '';
      const areaFilter = typeof req.query.area === 'string' ? req.query.area.trim() : '';
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 1000;

      if (confFilter && !['all', 'high', 'nominal', 'low'].includes(confFilter)) {
        res.status(400).json({ error: 'confidence must be one of all, high, nominal, low.' });
        return;
      }

      let cutoffMs: number | null = null;
      if (Number.isFinite(hoursRaw) && hoursRaw > 0) {
        cutoffMs = Date.now() - Math.min(hoursRaw, 24 * 60) * 3600 * 1000;
      } else if (Number.isFinite(daysRaw) && daysRaw > 0) {
        cutoffMs = Date.now() - Math.min(daysRaw, 60) * 86400 * 1000;
      } else if (sinceRaw) {
        const parsedSince = Date.parse(sinceRaw);
        if (Number.isNaN(parsedSince)) {
          res.status(400).json({ error: 'since must be a valid ISO-8601 timestamp.' });
          return;
        }
        cutoffMs = parsedSince;
      }

      const resolvedArea = areaFilter ? resolveFirmsStudyArea(areaFilter) : null;
      if (areaFilter && !resolvedArea) {
        res.status(400).json({ error: `Unknown area filter: ${areaFilter}` });
        return;
      }

      const limit = Number.isFinite(limitRaw)
        ? Math.max(1, Math.min(5000, Math.floor(limitRaw)))
        : 1000;

      const filtered = all.filter((row) => {
        if (cutoffMs !== null) {
          const ts = Date.parse(row.detectedAt);
          if (Number.isNaN(ts) || ts < cutoffMs) return false;
        }
        if (sourceFilter && sourceFilter !== 'all') {
          if (row.source !== sourceFilter && row.provider !== sourceFilter) return false;
        }
        if (satelliteFilter && satelliteFilter !== 'all') {
          if ((row.satellite || '').toLowerCase() !== satelliteFilter) return false;
        }
        if (confFilter && confFilter !== 'all') {
          if (normalizeFireConfidence(row.confidence) !== confFilter) return false;
        }
        if (resolvedArea) {
          const [west, south, east, north] = resolvedArea.bbox;
          if (row.lon < west || row.lon > east || row.lat < south || row.lat > north) return false;
        }
        return true;
      });

      const sliced = filtered.slice(0, limit);
      const formatParam =
        typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : '';
      if (formatParam === 'geojson') {
        res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.json({
          type: 'FeatureCollection',
          features: sliced.map((row) => ({
            type: 'Feature',
            id: row.id,
            geometry: {
              type: 'Point',
              coordinates: [row.lon, row.lat],
            },
            properties: {
              id: row.id,
              provider: row.provider,
              source: row.source ?? null,
              title: row.title,
              detectedAt: row.detectedAt,
              confidence: row.confidence,
              frp: row.frp,
              brightness: row.brightness ?? null,
              brightness2: row.brightness2 ?? null,
              satellite: row.satellite ?? null,
              instrument: row.instrument ?? null,
              daynight: row.daynight ?? null,
              scan: row.scan ?? null,
              track: row.track ?? null,
              version: row.version ?? null,
              areaTag: row.areaTag ?? null,
              attribution: row.attribution ?? null,
            },
          })),
          metadata: {
            totalStored: all.length,
            matchedCount: filtered.length,
            returnedCount: sliced.length,
            truncated: filtered.length > limit,
            fetchedAt: new Date().toISOString(),
          },
        });
        return;
      }

      res.json({
        hotspots: sliced,
        totalStored: all.length,
        matchedCount: filtered.length,
        truncated: filtered.length > limit,
        filtersApplied: {
          cutoffIso: cutoffMs !== null ? new Date(cutoffMs).toISOString() : null,
          source: sourceFilter || 'all',
          satellite: satelliteFilter || 'all',
          confidence: confFilter || 'all',
          area: resolvedArea?.id ?? 'all',
          limit,
        },
        fetchedAt: new Date().toISOString(),
        disclaimer:
          'Satellite-derived thermal anomalies / fire observations only; not confirmed wildfires or verified emergencies.',
      });
    } catch (err) {
      res.status(500).json({ error: sanitizeFirmsError(err) });
    }
  });

  app.post('/api/firms/ingest', requireIngestKey, async (req, res) => {
    const nowMs = Date.now();
    while (firmsIngestTimestamps.length > 0 && nowMs - firmsIngestTimestamps[0] > FIRMS_INGEST_WINDOW_MS) {
      firmsIngestTimestamps.shift();
    }
    if (firmsIngestTimestamps.length >= FIRMS_INGEST_MAX_PER_WINDOW) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((FIRMS_INGEST_WINDOW_MS - (nowMs - firmsIngestTimestamps[0])) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded: max ${FIRMS_INGEST_MAX_PER_WINDOW} FIRMS ingests per 10 minutes.`,
        retryAfterSec,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      areaId?: unknown;
      products?: unknown;
      dayRange?: unknown;
    };
    const areaId = typeof body.areaId === 'string' ? body.areaId.trim() : 'botswana';
    if (!resolveFirmsStudyArea(areaId)) {
      res.status(400).json({
        error: `Unknown study area ID: ${areaId}`,
        validAreas: getFirmsStudyAreas().map((a) => a.id),
      });
      return;
    }

    firmsIngestTimestamps.push(nowMs);
    try {
      const summary = await ingestFirmsHotspots({
        areaId,
        products: body.products,
        dayRange: body.dayRange,
      });
      const statusCode =
        summary.status === 'unavailable' ? 503 : summary.ok ? 200 : 502;
      res.status(statusCode).json(summary);
    } catch (err) {
      res.status(500).json({ error: sanitizeFirmsError(err) });
    }
  });

  app.get('/api/models', async (_req, res) => {
    const models = await getDbAdapter().listModels3D();
    res.json({ models, fetchedAt: new Date().toISOString() });
  });

  app.post('/api/models', (req, res) => {
    uploadModelMiddleware.single('file')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const errObj = uploadErr as { code?: string; statusCode?: number; message?: string };
        if (errObj.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'Uploaded 3D model exceeds the 250 MB size limit.' });
        }
        const status = errObj.statusCode === 415 ? 415 : 400;
        return res.status(status).json({ error: errObj.message || 'Model upload failed.' });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Multipart form field "file" is required.' });
      }

      const cleanupUploadedFile = () => {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          // ignore cleanup failure
        }
      };

      try {
        const format = getModelFormatFromFilename(file.originalname);
        if (!format) {
          cleanupUploadedFile();
          return res.status(415).json({
            error: 'Unsupported 3D model extension. Allowed: .glb, .gltf, .ply, .splat, .ksplat, .spz',
          });
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const db = getDbAdapter();
        const assets = await db.listAssets();
        const rawAssetId = typeof body.assetId === 'string' ? body.assetId.trim() : '';
        const linkedAsset = rawAssetId ? assets.find((a) => a.id === rawAssetId) ?? null : null;
        if (rawAssetId && !linkedAsset) {
          cleanupUploadedFile();
          return res.status(400).json({ error: `Referenced assetId "${rawAssetId}" does not exist.` });
        }

        const hasExplicitLon = body.lon !== undefined && String(body.lon).trim() !== '';
        const hasExplicitLat = body.lat !== undefined && String(body.lat).trim() !== '';
        const lon = hasExplicitLon
          ? Number(body.lon)
          : linkedAsset
          ? linkedAsset.lon
          : 25.9167;
        const lat = hasExplicitLat
          ? Number(body.lat)
          : linkedAsset
          ? linkedAsset.lat
          : -24.7167;

        if (!Number.isFinite(lon) || lon < -180 || lon > 180 || !Number.isFinite(lat) || lat < -90 || lat > 90) {
          cleanupUploadedFile();
          return res.status(400).json({ error: 'Valid WGS84 longitude [-180, 180] and latitude [-90, 90] are required.' });
        }

        const parseFiniteOr = (val: unknown, fallback: number, min: number, max: number) => {
          if (val === undefined || String(val).trim() === '') return fallback;
          const n = Number(val);
          if (!Number.isFinite(n)) return NaN;
          return Math.max(min, Math.min(max, n));
        };

        const heightOffsetM = parseFiniteOr(body.heightOffsetM, 0, -5000, 20000);
        const headingDeg = parseFiniteOr(body.headingDeg, 0, -360, 360);
        const pitchDeg = parseFiniteOr(body.pitchDeg, 0, -360, 360);
        const rollDeg = parseFiniteOr(body.rollDeg, 0, -360, 360);
        const scale = parseFiniteOr(body.scale, 1, 0.001, 1000);
        if (
          [heightOffsetM, headingDeg, pitchDeg, rollDeg, scale].some((n) => !Number.isFinite(n))
        ) {
          cleanupUploadedFile();
          return res.status(400).json({ error: 'Invalid numeric georeference parameter.' });
        }

        const requestedClass = typeof body.accuracyClass === 'string' ? body.accuracyClass.trim() : '';
        // Honesty guardrail: placing at an asset's approximate centroid without explicit coordinates forces 'approximate'
        let accuracyClass: Model3DAccuracyClass = ALLOWED_ACCURACY_CLASSES.has(
          requestedClass as Model3DAccuracyClass
        )
          ? (requestedClass as Model3DAccuracyClass)
          : 'approximate';
        if (linkedAsset && (!hasExplicitLon || !hasExplicitLat) && accuracyClass === 'survey-grade') {
          accuracyClass = 'approximate';
        }

        const nameInput = typeof body.name === 'string' ? body.name.trim() : '';
        const name = nameInput.slice(0, 140) || path.basename(file.originalname, path.extname(file.originalname));
        const sourceNote = typeof body.sourceNote === 'string' ? body.sourceNote.trim().slice(0, 500) : '';
        const nowIso = new Date().toISOString();
        const record: Model3DRecord = {
          id: `mdl-${crypto.randomUUID().slice(0, 12)}`,
          name,
          assetId: linkedAsset ? linkedAsset.id : null,
          format,
          filePath: path.basename(file.filename),
          fileSizeBytes: file.size,
          lon: Number(lon.toFixed(6)),
          lat: Number(lat.toFixed(6)),
          heightOffsetM,
          headingDeg,
          pitchDeg,
          rollDeg,
          scale,
          accuracyClass,
          sourceNote,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const saved = await db.insertModel3D(record);
        return res.status(201).json({ model: saved });
      } catch (err) {
        cleanupUploadedFile();
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to store 3D model metadata.',
        });
      }
    });
  });

  app.get('/api/models/:id/file', async (req, res) => {
    const model = await getDbAdapter().getModel3D(req.params.id);
    if (!model) {
      return res.status(404).json({ error: `3D model "${req.params.id}" not found.` });
    }
    const safePath = resolveSafeModelPath(model.filePath);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ error: '3D model binary file is missing from storage.' });
    }
    const contentType =
      model.format === 'glb'
        ? 'model/gltf-binary'
        : model.format === 'gltf'
        ? 'model/gltf+json'
        : 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(safePath);
  });

  app.patch('/api/models/:id', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const db = getDbAdapter();
    const existing = await db.getModel3D(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: `3D model "${req.params.id}" not found.` });
    }

    const patch: Parameters<typeof db.updateModel3D>[1] = {};
    if (typeof body.name === 'string' && body.name.trim()) {
      patch.name = body.name.trim().slice(0, 140);
    }
    if (body.assetId !== undefined) {
      if (body.assetId === null || body.assetId === '') {
        patch.assetId = null;
      } else if (typeof body.assetId === 'string') {
        const assets = await db.listAssets();
        const found = assets.find((a) => a.id === body.assetId);
        if (!found) {
          return res.status(400).json({ error: `Referenced assetId "${body.assetId}" does not exist.` });
        }
        patch.assetId = found.id;
      }
    }
    if (typeof body.lon === 'number' && Number.isFinite(body.lon) && body.lon >= -180 && body.lon <= 180) {
      patch.lon = Number(body.lon.toFixed(6));
    }
    if (typeof body.lat === 'number' && Number.isFinite(body.lat) && body.lat >= -90 && body.lat <= 90) {
      patch.lat = Number(body.lat.toFixed(6));
    }
    if (typeof body.heightOffsetM === 'number' && Number.isFinite(body.heightOffsetM)) {
      patch.heightOffsetM = Math.max(-5000, Math.min(20000, body.heightOffsetM));
    }
    if (typeof body.headingDeg === 'number' && Number.isFinite(body.headingDeg)) {
      patch.headingDeg = Math.max(-360, Math.min(360, body.headingDeg));
    }
    if (typeof body.pitchDeg === 'number' && Number.isFinite(body.pitchDeg)) {
      patch.pitchDeg = Math.max(-360, Math.min(360, body.pitchDeg));
    }
    if (typeof body.rollDeg === 'number' && Number.isFinite(body.rollDeg)) {
      patch.rollDeg = Math.max(-360, Math.min(360, body.rollDeg));
    }
    if (typeof body.scale === 'number' && Number.isFinite(body.scale) && body.scale > 0) {
      patch.scale = Math.max(0.001, Math.min(1000, body.scale));
    }
    if (
      typeof body.accuracyClass === 'string' &&
      ALLOWED_ACCURACY_CLASSES.has(body.accuracyClass as Model3DAccuracyClass)
    ) {
      patch.accuracyClass = body.accuracyClass as Model3DAccuracyClass;
    }
    if (typeof body.sourceNote === 'string') {
      patch.sourceNote = body.sourceNote.trim().slice(0, 500);
    }

    const updated = await db.updateModel3D(req.params.id, patch);
    return res.json({ model: updated });
  });

  app.delete('/api/models/:id', async (req, res) => {
    const deleted = await getDbAdapter().deleteModel3D(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: `3D model "${req.params.id}" not found.` });
    }
    const safePath = resolveSafeModelPath(deleted.filePath);
    if (safePath && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // non-fatal unlink error
      }
    }
    return res.json({ ok: true, id: deleted.id });
  });

  app.post('/api/ingest', requireIngestKey, async (req, res) => {
    const body = (req.body ?? {}) as {
      forceSynthetic?: boolean;
      allowSyntheticFallback?: boolean;
    };
    const result = await runIngest({
      forceSynthetic: Boolean(body.forceSynthetic),
      allowSyntheticFallback: Boolean(body.allowSyntheticFallback),
    });
    const statusCode = result.status === 'failed' ? 502 : 200;
    res.status(statusCode).json({
      ...result,
      overview: await getDbAdapter().getOverviewPayload(),
    });
  });

  app.patch('/api/alerts', requireOperator, async (req, res) => {
    const { id, status, note } = (req.body ?? {}) as {
      id?: string;
      status?: string;
      note?: string;
    };
    if (!id || (status !== 'open' && status !== 'acknowledged' && status !== 'resolved')) {
      return res.status(400).json({ error: 'Valid alert id and status (open|acknowledged|resolved) required.' });
    }
    const identity = resolveAuthIdentity(req);
    const db = getDbAdapter();
    const updated = await db.updateAlertStatusInDb(
      id,
      status,
      identity.email,
      typeof note === 'string' ? note.trim() : ''
    );
    if (!updated) {
      return res.status(404).json({ error: `Alert "${id}" not found.` });
    }
    return res.json({ alert: updated, logs: await db.listAlertLogs(50) });
  });

  app.get('/api/alerts/logs', async (_req, res) => {
    res.json({ logs: await getDbAdapter().listAlertLogs(100) });
  });

  app.get('/api/polygons/risk', async (req, res) => {
    const db = getDbAdapter();
    const rawLayer = typeof req.query.layer === 'string' ? req.query.layer : 'h3-res4';
    const layer: PolygonLayerId =
      rawLayer === 'h3-res5' || rawLayer === 'catchments' || rawLayer === 'adm1'
        ? rawLayer
        : 'h3-res4';
    const requestedDate = typeof req.query.date === 'string' ? req.query.date : undefined;

    const queryLayer: PolygonLayerId = layer === 'h3-res5' ? 'h3-res4' : layer;
    const dates = await db.listPolygonRiskDates(queryLayer);
    const todayStr = new Date().toISOString().slice(0, 10);
    const targetDate =
      requestedDate && dates.includes(requestedDate)
        ? requestedDate
        : dates.includes(todayStr)
        ? todayStr
        : dates[dates.length - 1] ?? todayStr;

    const baseRows = dates.length > 0 ? await db.listPolygonRisks(queryLayer, targetDate) : [];
    let rows: PolygonRiskRecord[] = baseRows;
    if (layer === 'h3-res5' && baseRows.length > 0) {
      const catalog = getGeoCatalog();
      const parentMap = new Map(baseRows.map((r) => [r.polygonId, r]));
      rows = catalog.h3Res5
        .map((cell): PolygonRiskRecord | null => {
          const parentRow = cell.parentH3Res4 ? parentMap.get(cell.parentH3Res4) : undefined;
          if (!parentRow) return null;
          return {
            ...parentRow,
            polygonId: cell.polygonId,
            layer: 'h3-res5',
            source: `${parentRow.source} (parent H3 res-4)`,
          };
        })
        .filter((r): r is PolygonRiskRecord => r !== null);
    }

    res.json({
      layer,
      date: targetDate,
      availableDates: dates,
      count: rows.length,
      source: rows[0]?.source ?? null,
      fetchedAt: rows[0]?.fetchedAt ?? null,
      rows,
    });
  });

  app.get('/api/polygons/risk-series', async (req, res) => {
    const db = getDbAdapter();
    const rawLayer = typeof req.query.layer === 'string' ? req.query.layer : 'h3-res4';
    const layer: PolygonLayerId =
      rawLayer === 'h3-res5' || rawLayer === 'catchments' || rawLayer === 'adm1'
        ? rawLayer
        : 'h3-res4';
    const queryLayer: PolygonLayerId = layer === 'h3-res5' ? 'h3-res4' : layer;
    const dates = await db.listPolygonRiskDates(queryLayer);
    const allRows = dates.length > 0 ? await db.listPolygonRisks(queryLayer) : [];
    const byDate: Record<string, PolygonRiskRecord[]> = {};
    for (const d of dates) byDate[d] = [];
    for (const r of allRows) {
      if (!byDate[r.date]) byDate[r.date] = [];
      byDate[r.date].push(r);
    }

    res.json({
      layer,
      dates,
      totalRows: allRows.length,
      era5RegionsCached: Math.round((await db.listEra5Baselines()).length / 366),
      source: allRows[0]?.source ?? null,
      fetchedAt: allRows[0]?.fetchedAt ?? null,
      byDate,
    });
  });

  app.patch('/api/assets/:id', requireOperator, async (req, res) => {
    const assetId = req.params.id;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = await getDbAdapter().updateAssetSensitivity(assetId, {
      floodSensitivity: typeof body.floodSensitivity === 'number' ? body.floodSensitivity : undefined,
      droughtSensitivity: typeof body.droughtSensitivity === 'number' ? body.droughtSensitivity : undefined,
      heatSensitivity: typeof body.heatSensitivity === 'number' ? body.heatSensitivity : undefined,
      soilCapacityMm: typeof body.soilCapacityMm === 'number' ? body.soilCapacityMm : undefined,
      floodThresholdMm: typeof body.floodThresholdMm === 'number' ? body.floodThresholdMm : undefined,
      heatThresholdC: typeof body.heatThresholdC === 'number' ? body.heatThresholdC : undefined,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
    });
    if (!updated) {
      return res.status(404).json({ error: `Asset "${assetId}" not found.` });
    }
    return res.json({ asset: updated });
  });

  app.get('/api/simulate', async (_req, res) => {
    res.json({ runs: await getDbAdapter().listSimulationRuns(20) });
  });

  app.post('/api/simulate', async (req, res) => {
    const body = (req.body ?? {}) as {
      name?: string;
      scope?: 'portfolio' | 'asset';
      targetAssetId?: string;
      rainMmPerDay?: number;
      tempDeltaC?: number;
      durationDays?: number;
      horizonDays?: number;
    };
    const db = getDbAdapter();
    const assets = await db.listAssets();
    const overview = await db.getOverviewPayload();
    const scope: 'portfolio' | 'asset' = body.scope === 'asset' ? 'asset' : 'portfolio';
    const targetAssetId = scope === 'asset' ? body.targetAssetId || assets[0]?.id || null : null;
    const params = {
      name: body.name || `${scope === 'asset' ? targetAssetId : 'Portfolio'} · ${body.rainMmPerDay ?? 55}mm · ${body.durationDays ?? 3}d`,
      scope,
      targetAssetId: targetAssetId ?? undefined,
      rainMmPerDay: Number(body.rainMmPerDay ?? 55),
      tempDeltaC: Number(body.tempDeltaC ?? 1.5),
      durationDays: Number(body.durationDays ?? 3),
      horizonDays: Number(body.horizonDays ?? 14),
    };

    const { results, summary } = runScenarioSimulation(assets, overview.observationsByAsset, params);
    const saved = await db.saveSimulationRun({
      id: `sim-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: params.name,
      scope,
      targetAssetId,
      params,
      summary,
      results,
    });
    res.json({ run: saved });
  });

  app.post('/api/briefing', async (req, res) => {
    const body = (req.body ?? {}) as {
      selectedAssetId?: string;
      polygon?: {
        layer: PolygonLayerId | 'asset-footprints' | 'destine-era5-grid' | 'chirps-rainfall';
        polygonId: string;
        title?: string;
        date?: string;
      };
      activeLayers?: string[];
      question?: string;
    };
    const overview = await getDbAdapter().getOverviewPayload();
    const briefing = await generateGroundedBriefing(overview, body);
    res.json(briefing);
  });

  app.get('/api/audit', async (req, res) => {
    const renderedLayerCount =
      typeof req.query.renderedLayerCount === 'string'
        ? Number(req.query.renderedLayerCount)
        : undefined;
    const legendCount =
      typeof req.query.legendCount === 'string'
        ? Number(req.query.legendCount)
        : undefined;
    const probeUrl = typeof req.query.probeUrl === 'string' ? req.query.probeUrl : undefined;
    const audit = await runPlatformAudit({
      renderedLayerCount: Number.isFinite(renderedLayerCount) ? renderedLayerCount : undefined,
      legendCount: Number.isFinite(legendCount) ? legendCount : undefined,
      probeUrl,
    });
    res.json(audit);
  });

  app.post('/api/datasets/validate', (req, res) => {
    const body = (req.body ?? {}) as {
      format?: string;
      filename?: string;
      content?: string;
    };
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ valid: false, errors: ['File content is empty.'] });
    }
    if (content.length > 512 * 1024) {
      return res.status(400).json({ valid: false, errors: ['File exceeds 512 KB upload validation limit.'] });
    }

    const fmt = body.format === 'geojson' || body.filename?.endsWith('.geojson') || body.filename?.endsWith('.json')
      ? 'geojson'
      : 'csv';

    if (fmt === 'geojson') {
      try {
        const parsed = JSON.parse(content) as {
          type?: string;
          features?: Array<{ type?: string; geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }>;
        };
        if (parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
          return res.status(400).json({
            valid: false,
            errors: ['GeoJSON must be a FeatureCollection with a features array.'],
          });
        }
        const errors: string[] = [];
        parsed.features.forEach((f, idx) => {
          if (f.type !== 'Feature' || !f.geometry || !f.geometry.type || !f.geometry.coordinates) {
            errors.push(`Feature ${idx + 1} is missing valid geometry.`);
          }
        });
        if (errors.length > 0) {
          return res.status(400).json({ valid: false, errors: errors.slice(0, 10) });
        }
        return res.json({
          valid: true,
          format: 'geojson',
          summary: `${parsed.features.length} valid GeoJSON feature(s) verified.`,
          count: parsed.features.length,
        });
      } catch (err) {
        return res.status(400).json({
          valid: false,
          errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid GeoJSON syntax.'],
        });
      }
    }

    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return res.status(400).json({
        valid: false,
        errors: ['CSV must include a header row and at least one data row.'],
      });
    }
    const headers = lines[0].split(',').map((h) => h.trim());
    if (headers.length < 2 || !headers.some((h) => /asset|id|date|lat|name/i.test(h))) {
      return res.status(400).json({
        valid: false,
        errors: ['CSV header must contain recognized columns (e.g. assetId, date, lat/lon, or name).'],
      });
    }
    const rowErrors: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      if (cols.length !== headers.length) {
        rowErrors.push(`Row ${i + 1} has ${cols.length} column(s); expected ${headers.length}.`);
      }
    }
    if (rowErrors.length > 0) {
      return res.status(400).json({ valid: false, errors: rowErrors.slice(0, 10) });
    }
    return res.json({
      valid: true,
      format: 'csv',
      summary: `${lines.length - 1} CSV row(s) across ${headers.length} column(s) verified.`,
      count: lines.length - 1,
      headers,
    });
  });

  app.get('/api/export', async (req, res) => {
    const db = getDbAdapter();
    const assetId = typeof req.query.assetId === 'string' ? req.query.assetId : undefined;
    const format = req.query.format === 'json' ? 'json' : 'csv';
    const observations = await db.listObservations(assetId);
    const scores = await db.listRiskScores(assetId);

    if (format === 'json') {
      return res.json({ assetId: assetId ?? 'all', observations, scores });
    }

    const scoreMap = new Map<string, (typeof scores)[number]>();
    for (const s of scores) {
      scoreMap.set(`${s.assetId}|${s.date}`, s);
    }

    const headers = [
      'assetId',
      'date',
      'isForecast',
      'precipMm',
      'tempMaxC',
      'tempMinC',
      'et0Mm',
      'windMaxKmh',
      'riverDischargeM3s',
      'waterStoreMm',
      'floodIndex',
      'droughtIndex',
      'heatIndex',
      'compositeRisk',
      'riskLevel',
      'source',
      'fetchedAt',
    ];
    const lines = [headers.join(',')];
    for (const o of observations) {
      const sc = scoreMap.get(`${o.assetId}|${o.date}`);
      lines.push(
        [
          o.assetId,
          o.date,
          o.isForecast ? 'true' : 'false',
          o.precipMm ?? '',
          o.tempMaxC ?? '',
          o.tempMinC ?? '',
          o.et0Mm ?? '',
          o.windMaxKmh ?? '',
          o.riverDischargeM3s ?? '',
          sc?.waterStoreMm ?? '',
          sc?.floodIndex ?? '',
          sc?.droughtIndex ?? '',
          sc?.heatIndex ?? '',
          sc?.compositeRisk ?? '',
          sc?.riskLevel ?? '',
          `"${String(o.source).replace(/"/g, '""')}"`,
          o.fetchedAt,
        ].join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="gcdtp-export-${assetId || 'portfolio'}.csv"`
    );
    return res.send(lines.join('\n'));
  });

  app.get('/api/assets/:id/coverage', async (req, res) => {
    try {
      const identity = resolveAuthIdentity(req);
      const payload = await buildAssetIntelligencePayload(req.params.id, identity);
      if (!payload) {
        return res.status(404).json({ error: `Asset "${req.params.id}" not found.` });
      }
      return res.json(payload.coverage);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate asset coverage.',
      });
    }
  });

  app.get('/api/assets/:id/intelligence', async (req, res) => {
    try {
      const identity = resolveAuthIdentity(req);
      const payload = await buildAssetIntelligencePayload(req.params.id, identity);
      if (!payload) {
        return res.status(404).json({ error: `Asset "${req.params.id}" not found.` });
      }
      return res.json(payload);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build asset intelligence workspace.',
      });
    }
  });

  app.get('/api/assets/:id/report', async (req, res) => {
    try {
      const identity = resolveAuthIdentity(req);
      const payload = await buildAssetIntelligencePayload(req.params.id, identity);
      if (!payload) {
        return res.status(404).json({ error: `Asset "${req.params.id}" not found.` });
      }
      const formatRaw = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
      const format: 'json' | 'md' | 'csv' =
        formatRaw === 'md' || formatRaw === 'markdown'
          ? 'md'
          : formatRaw === 'csv'
          ? 'csv'
          : 'json';
      const report = buildAssetReportPayload(payload);

      if (format === 'md') {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${sanitizeReportFilename(payload.asset.id, 'md')}"`
        );
        return res.send(buildAssetReportMarkdown(report));
      }
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${sanitizeReportFilename(payload.asset.id, 'csv')}"`
        );
        return res.send(buildAssetReportCsv(report));
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeReportFilename(payload.asset.id, 'json')}"`
      );
      return res.json(report);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate asset intelligence report.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DigiTwin XR — GCDTP server listening on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      void getDbAdapter()
        .init()
        .then(async () => {
          await computeAssetLinks();
          void syncOsmAssetFootprints().catch(() => {});
          const [sources, links] = await Promise.all([
            getDbAdapter().listDataSources(),
            getDbAdapter().listAssetLinks(),
          ]);
          const missingScenesOnAssets = links.some(
            (l) => !l.latestS2SceneId || !l.latestWofsSceneId
          );
          const hasFirmsKey = Boolean(process.env.FIRMS_MAP_KEY?.trim());
          const hasDestineKey = Boolean(process.env.DESTINE_EDH_API_KEY?.trim());
          const needsActivation =
            missingScenesOnAssets ||
            sources.some((s) => {
              if (
                s.key !== 'pc-sentinel2' &&
                s.key !== 'dea-wofs' &&
                s.key !== 'nasa-firms' &&
                s.key !== 'open-meteo-ensemble' &&
                s.key !== 'chirps-prelim' &&
                s.key !== 'destine-edh'
              ) {
                return false;
              }
              if (s.key === 'destine-edh') {
                return hasDestineKey && (s.status !== 'live' || !s.lastSyncAt);
              }
              if (s.status !== 'live' || !s.lastSyncAt) return true;
              if ((s.key === 'pc-sentinel2' || s.key === 'dea-wofs') && s.recordCount === 0) {
                return true;
              }
              if (
                s.key === 'nasa-firms' &&
                hasFirmsKey &&
                (s.recordCount === 0 ||
                  /FIRMS_MAP_KEY not set|EONET fallback/i.test(s.lastError ?? ''))
              ) {
                return true;
              }
              return false;
            });
          if (needsActivation) {
            void activateAllSources().catch(() => {});
          }
          startIngestScheduler();
        })
        .catch((err) => {
          console.error('Background DB/ingest startup error:', err);
        });
    }, 150);
  });
}

startServer();
