import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { AOI_REGISTRY, getFirstVerifiedAoi } from './src/data/aoiRegistry';
import type {
  AoiBoundaryRecord,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from './src/types/gcdtp';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const PC_STAC_SEARCH_URL = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const STALE_SCENE_AGE_DAYS = 30;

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
