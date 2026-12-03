import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { AOI_REGISTRY, getFirstVerifiedAoi } from './src/data/aoiRegistry';
import type {
  AoiBoundaryRecord,
  GaboroneNotwaneHydroStatus,
  OsmContextResponse,
  OsmPointFeature,
  OsmRoadFeature,
  Sentinel2SceneMetadata,
  StacSearchStatus,
  WofsAoiId,
  WofsSceneMetadata,
} from './src/types/gcdtp';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const PC_STAC_SEARCH_URL = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const DEA_STAC_SEARCH_URL = 'https://explorer.digitalearth.africa/stac/search';
const DEA_OWS_URL = 'https://ows.digitalearth.africa/';
const STALE_SCENE_AGE_DAYS = 30;

const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const MAX_OSM_SPAN_DEG = 0.06; // ~6.7 km max local window per side (~41 km2 max)
const OSM_CACHE_TTL_MS = 15 * 60 * 1000;
const OSM_CACHE_MAX_ENTRIES = 30;
const OSM_ROAD_LIMIT = 80;
const OSM_BUILDING_LIMIT = 100;
const OSM_FACILITY_LIMIT = 40;

const osmContextCache = new Map<string, { expiresAt: number; payload: OsmContextResponse }>();

function clampToBoundedLocalBbox(rawBbox?: number[]): {
  bbox: [number, number, number, number];
  clamped: boolean;
  areaKm2: number;
} {
  const defaultBbox: [number, number, number, number] = [25.88, -24.74, 25.94, -24.68];
  let [west, south, east, north] =
    Array.isArray(rawBbox) &&
    rawBbox.length === 4 &&
    rawBbox.every((n) => typeof n === 'number' && Number.isFinite(n))
      ? (rawBbox as [number, number, number, number])
      : defaultBbox;

  if (west >= east || south >= north) {
    [west, south, east, north] = defaultBbox;
  }

  let clamped = false;
  const lonSpan = east - west;
  const latSpan = north - south;
  if (lonSpan > MAX_OSM_SPAN_DEG) {
    const midLon = (west + east) / 2;
    west = midLon - MAX_OSM_SPAN_DEG / 2;
    east = midLon + MAX_OSM_SPAN_DEG / 2;
    clamped = true;
  }
  if (latSpan > MAX_OSM_SPAN_DEG) {
    const midLat = (south + north) / 2;
    south = midLat - MAX_OSM_SPAN_DEG / 2;
    north = midLat + MAX_OSM_SPAN_DEG / 2;
    clamped = true;
  }

  const rounded: [number, number, number, number] = [
    Number(west.toFixed(4)),
    Number(south.toFixed(4)),
    Number(east.toFixed(4)),
    Number(north.toFixed(4)),
  ];
  const midLatRad = (((rounded[1] + rounded[3]) / 2) * Math.PI) / 180;
  const widthKm = (rounded[2] - rounded[0]) * 111.32 * Math.cos(midLatRad);
  const heightKm = (rounded[3] - rounded[1]) * 110.57;
  const areaKm2 = Number(Math.max(0.01, widthKm * heightKm).toFixed(1));

  return { bbox: rounded, clamped, areaKm2 };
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

function buildFallbackRecommendation(
  stepId: string,
  stepName: string,
  activeLayer: string,
  extraContext: Record<string, unknown>
): string {
  const assetName = String(extraContext?.selected_asset_name || 'SADC Regional Corridor');
  const assetId = String(extraContext?.selected_asset_id || 'SADC-CORE');
  const year = String(extraContext?.selected_timeline_year || '2026');
  const userQuery = String(extraContext?.userQuery || '');

  if (stepId === 'COPILOT-PROMPT' && userQuery) {
    return `**Static Fallback Briefing (Illustrative Template · ${year}):**\n- **Query Focus:** ${userQuery}\n- **Selected Context:** ${assetName} (${assetId}) | Active catalog layers: ${activeLayer || 'Baseline'}\n- **Note:** Generated from a static fallback template (Gemini API unavailable or unconfigured); values do not reflect live measured conditions or calculated Planetary Computer imagery.\n- **Scenario Action Example:** Evaluate floating solar evaporation covers and verify optical vegetation/surface cover via the Gaborone ADM2 Sentinel-2 L2A layer alongside Open-Meteo weather nodes.`;
  }

  return `**Static Fallback Briefing (Illustrative Scenario — ${stepName} · ${stepId} · ${year}):**\n- **Target Focus:** ${assetName} (${assetId})\n- **Selected Layers:** ${activeLayer || 'Executive KPIs & Infrastructure Registry'}\n- **Note:** Static scenario template (no live sensor inference or Planetary Computer calculation performed in this fallback).\n- **Scenario Illustration:** Demo stress profiles across Botswana's South-East and Central corridors illustrate potential drought and peak thermal planning priorities.\n- **Example Intervention:** Explore hybrid solar microgrids, targeted reservoir evaporation mitigation, and climate-resilience financing options.`;
}

async function startServer() {
  const app = express();
  app.use(express.json());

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

      if (stacRes.status === 429) {
        const retryAfter = stacRes.headers.get('retry-after');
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

      if (!selected) {
        return res.json({
          status: 'no-scene' satisfies StacSearchStatus,
          aoiId: aoi.id,
          scene: null,
          candidateCount: 0,
          message: `No Sentinel-2 L2A scenes found for ${aoi.name} within the past ${clampedLookback} days at <=${clampedCloud}% cloud cover.`,
        });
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
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return res.status(504).json({
        status: 'network-error' satisfies StacSearchStatus,
        aoiId: aoi.id,
        scene: null,
        message: isAbort
          ? 'Planetary Computer STAC request timed out after 12s.'
          : err instanceof Error
          ? `Planetary Computer STAC network error: ${err.message}`
          : 'Planetary Computer STAC network error.',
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

    // Optional Google Flood Forecasting API check (strictly server-side)
    const floodApiKey = process.env.GOOGLE_FLOOD_API_KEY;
    let floodForecast: GaboroneNotwaneHydroStatus['floodForecast'] = {
      status: 'unavailable',
      badge: 'Forecast unavailable',
      reason:
        'Google Flood Forecasting API key (GOOGLE_FLOOD_API_KEY) is not configured on the server.',
      gaugeCount: 0,
      provider: 'Google Flood Forecasting API (Optional)',
    };

    if (floodApiKey && floodApiKey.trim() !== '') {
      const floodController = new AbortController();
      const floodTimeout = setTimeout(() => floodController.abort(), 8000);
      try {
        const searchRes = await fetch(
          `https://floodforecasting.googleapis.com/v1/gauges:searchGaugesByArea?key=${encodeURIComponent(
            floodApiKey
          )}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: floodController.signal,
            body: JSON.stringify({
              regionCode: 'BW',
              pageSize: 10,
            }),
          }
        );
        clearTimeout(floodTimeout);
        if (!searchRes.ok) {
          floodForecast = {
            status: 'unavailable',
            badge: 'Forecast unavailable',
            reason: `Google Flood Forecasting API returned HTTP ${searchRes.status} (key unapproved or restricted).`,
            gaugeCount: 0,
            provider: 'Google Flood Forecasting API',
          };
        } else {
          const gaugePayload = (await searchRes.json()) as {
            gauges?: Array<{ gaugeId?: string }>;
          };
          const gauges = Array.isArray(gaugePayload.gauges) ? gaugePayload.gauges : [];
          if (gauges.length === 0) {
            floodForecast = {
              status: 'unavailable',
              badge: 'Forecast unavailable',
              reason: 'No active Google Flood Forecasting gauges found for Botswana (BW) in query.',
              gaugeCount: 0,
              provider: 'Google Flood Forecasting API',
            };
          } else {
            floodForecast = {
              status: 'ok',
              badge: `${gauges.length} gauge(s) found`,
              reason: `Connected to Google Flood Forecasting API (${gauges.length} BW gauge(s) returned).`,
              gaugeCount: gauges.length,
              provider: 'Google Flood Forecasting API',
            };
          }
        }
      } catch (err) {
        clearTimeout(floodTimeout);
        floodForecast = {
          status: 'unavailable',
          badge: 'Forecast unavailable',
          reason:
            err instanceof Error
              ? `Google Flood Forecasting API unreachable: ${err.message}`
              : 'Google Flood Forecasting API unreachable.',
          gaugeCount: 0,
          provider: 'Google Flood Forecasting API',
        };
      }
    }

    const responsePayload: GaboroneNotwaneHydroStatus = {
      fetchedAt: new Date().toISOString(),
      wofs: wofsResult,
      chirpsRamp: {
        status: 'unavailable',
        label: 'Unavailable / Not connected',
        units: 'mm/day',
        reason:
          'No reliable direct current feed verified (NOAA ERDDAP chirps20GlobalDailyP05 stops at 2026-06-30; SERVIR ClimateSERV returned empty series for current window; UCSB CHC 2026 GeoTIFF path returned 404). Open-Meteo remains point forecast context only.',
      },
      floodForecast,
      exposure: {
        status: 'not-assessed',
        label: 'Not yet assessed',
        reason:
          'Adjacent-area exposure (roads, buildings, settlements, population) requires both a verified observed/forecast flood inundation polygon and an attributed exposure dataset.',
      },
    };

    return res.json(responsePayload);
  });

  app.post('/api/osm/context', async (req, res) => {
    const rawBbox = (req.body as { bbox?: number[] } | undefined)?.bbox;
    const { bbox, clamped, areaKm2 } = clampToBoundedLocalBbox(rawBbox);
    const [west, south, east, north] = bbox;
    const cacheKey = bbox.map((n) => n.toFixed(3)).join(',');

    const cached = osmContextCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({
        ...cached.payload,
        cached: true,
      } satisfies OsmContextResponse);
    }

    const query = `[out:json][timeout:14];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"](${south},${west},${north},${east}););out geom ${OSM_ROAD_LIMIT};(way["building"](${south},${west},${north},${east}););out center ${OSM_BUILDING_LIMIT};(nw["amenity"~"^(hospital|clinic|school|college|university|fire_station|police|community_centre|townhall)$"](${south},${west},${north},${east});nw["man_made"~"^(water_works|reservoir_covered|pumping_station|water_tower|dam|wastewater_plant)$"](${south},${west},${north},${east});nw["waterway"="dam"](${south},${west},${north},${east});nw["power"~"^(substation|plant)$"](${south},${west},${north},${east}););out center ${OSM_FACILITY_LIMIT};`;

    let lastStatusCode = 502;
    let lastErrorType: 'throttled' | 'timeout' | 'error' = 'error';
    let lastErrorMessage = 'OpenStreetMap Overpass query failed.';

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const ovRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': 'GCDTP-SpatialContext/1.0 (hydrology-context)',
          },
          signal: controller.signal,
          body: `data=${encodeURIComponent(query)}`,
        });
        clearTimeout(timeoutId);

        if (ovRes.status === 429) {
          lastStatusCode = 429;
          lastErrorType = 'throttled';
          lastErrorMessage = 'Overpass API rate limited (HTTP 429). Please retry shortly.';
          continue;
        }
        if (ovRes.status === 504 || ovRes.status === 502) {
          lastStatusCode = ovRes.status;
          lastErrorType = 'timeout';
          lastErrorMessage = `Overpass API capacity/timeout (HTTP ${ovRes.status}).`;
          continue;
        }
        if (!ovRes.ok) {
          lastStatusCode = 502;
          lastErrorType = 'error';
          lastErrorMessage = `Overpass API returned HTTP ${ovRes.status}.`;
          continue;
        }

        const rawText = await ovRes.text();
        if (!rawText.trim().startsWith('{')) {
          lastStatusCode = 502;
          lastErrorType = 'error';
          lastErrorMessage = 'Overpass mirror returned non-JSON error payload.';
          continue;
        }

        const parsed = JSON.parse(rawText) as {
          elements?: Array<{
            id: number;
            type: 'node' | 'way' | 'relation';
            lat?: number;
            lon?: number;
            center?: { lat: number; lon: number };
            geometry?: Array<{ lat: number; lon: number }>;
            tags?: Record<string, string>;
          }>;
        };

        const elements = Array.isArray(parsed.elements) ? parsed.elements : [];
        const roads: OsmRoadFeature[] = [];
        const buildings: OsmPointFeature[] = [];
        const facilities: OsmPointFeature[] = [];

        for (const el of elements) {
          const tags = el.tags || {};
          if (tags.highway && Array.isArray(el.geometry) && el.geometry.length >= 2) {
            if (roads.length < OSM_ROAD_LIMIT) {
              roads.push({
                id: el.id,
                highway: tags.highway,
                name: tags.name,
                coordinates: el.geometry.map((pt) => [
                  Number(pt.lon.toFixed(6)),
                  Number(pt.lat.toFixed(6)),
                ]),
              });
            }
          } else if (tags.building) {
            const lon = el.lon ?? el.center?.lon;
            const lat = el.lat ?? el.center?.lat;
            if (typeof lon === 'number' && typeof lat === 'number' && buildings.length < OSM_BUILDING_LIMIT) {
              buildings.push({
                id: el.id,
                kind: 'building',
                category: tags.building,
                name: tags.name,
                lon: Number(lon.toFixed(6)),
                lat: Number(lat.toFixed(6)),
              });
            }
          } else {
            const lon = el.lon ?? el.center?.lon;
            const lat = el.lat ?? el.center?.lat;
            const cat =
              tags.man_made || tags.waterway || tags.power || tags.amenity || 'facility';
            if (typeof lon === 'number' && typeof lat === 'number' && facilities.length < OSM_FACILITY_LIMIT) {
              facilities.push({
                id: el.id,
                kind: 'facility',
                category: cat,
                name: tags.name,
                lon: Number(lon.toFixed(6)),
                lat: Number(lat.toFixed(6)),
              });
            }
          }
        }

        const total = roads.length + buildings.length + facilities.length;
        const truncated =
          roads.length >= OSM_ROAD_LIMIT ||
          buildings.length >= OSM_BUILDING_LIMIT ||
          facilities.length >= OSM_FACILITY_LIMIT;

        const payload: OsmContextResponse = {
          status: total === 0 ? 'empty' : 'ok',
          message:
            total === 0
              ? `No mapped OSM roads, buildings, or facilities returned in this ${areaKm2} km² local window.`
              : `Loaded bounded local OSM context (${areaKm2} km² window${
                  truncated ? ', capped at query limits' : ''
                }). Map context only.`,
          retrievedAt: new Date().toISOString(),
          cached: false,
          queriedBbox: bbox,
          queriedAreaKm2: areaKm2,
          clampedToLocalWindow: clamped,
          truncated,
          attribution: '© OpenStreetMap contributors',
          licenseName: 'ODbL',
          licenseUrl: 'https://www.openstreetmap.org/copyright',
          counts: {
            roads: roads.length,
            buildings: buildings.length,
            facilities: facilities.length,
          },
          roads,
          buildings,
          facilities,
        };

        if (osmContextCache.size >= OSM_CACHE_MAX_ENTRIES) {
          const oldestKey = osmContextCache.keys().next().value;
          if (oldestKey) osmContextCache.delete(oldestKey);
        }
        osmContextCache.set(cacheKey, { expiresAt: Date.now() + OSM_CACHE_TTL_MS, payload });

        return res.json(payload);
      } catch (err) {
        clearTimeout(timeoutId);
        const isAbort = err instanceof Error && err.name === 'AbortError';
        lastStatusCode = 504;
        lastErrorType = isAbort ? 'timeout' : 'error';
        lastErrorMessage = isAbort
          ? 'Overpass request timed out after 15s.'
          : err instanceof Error
          ? `Overpass network error: ${err.message}`
          : 'Overpass network error.';
      }
    }

    return res.status(lastStatusCode).json({
      status: lastErrorType,
      message: lastErrorMessage,
      retrievedAt: new Date().toISOString(),
      cached: false,
      queriedBbox: bbox,
      queriedAreaKm2: areaKm2,
      clampedToLocalWindow: clamped,
      truncated: false,
      attribution: '© OpenStreetMap contributors',
      licenseName: 'ODbL',
      licenseUrl: 'https://www.openstreetmap.org/copyright',
      counts: { roads: 0, buildings: 0, facilities: 0 },
      roads: [],
      buildings: [],
      facilities: [],
    } satisfies OsmContextResponse);
  });

  app.post('/api/recommendations', async (req, res) => {
    const {
      stepId = 'STEP-001',
      stepName = 'Situation Overview',
      activeLayer = '',
      extraContext = {},
    } = req.body ?? {};

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return res.json({
        report: buildFallbackRecommendation(stepId, stepName, activeLayer, extraContext),
        source: 'fallback',
      });
    }

    try {
      const ai = new GoogleGenAI({ apiKey });
      const prompt = [
        'You are the GeoClimate Digital Twin Platform (GCDTP) Strategic Advisor for Botswana and the SADC region.',
        `Stage: ${stepId} — ${stepName}`,
        `Active Geospatial Layers: ${activeLayer || 'Baseline'}`,
        `Context JSON: ${JSON.stringify(extraContext)}`,
        'Provide a concise, structured executive infrastructure resilience briefing (4-5 bullet points with concrete metrics and actionable interventions).',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });

      if (response.text) {
        return res.json({ report: response.text, source: 'gemini' });
      }
      return res.json({
        report: buildFallbackRecommendation(stepId, stepName, activeLayer, extraContext),
        source: 'fallback',
      });
    } catch (err) {
      console.warn('Gemini recommendation fallback:', err);
      return res.json({
        report: buildFallbackRecommendation(stepId, stepName, activeLayer, extraContext),
        source: 'fallback',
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
  });
}

startServer();
