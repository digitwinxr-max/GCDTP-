import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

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
    return `**GCDTP GeoAI Synthesis (${year}):**\n- **Query Focus:** ${userQuery}\n- **Target Twin:** ${assetName} (${assetId})\n- **Spatial Context:** Active layers (${activeLayer || 'Baseline'}) indicate elevated South-East thermal and evaporation exposure across Gaborone Reservoir & North-South Carrier corridors.\n- **Recommended Action:** Prioritize modular floating solar shade deployment (12 MW) and continuous Sentinel-2 NDWI/LST monitoring to safeguard critical infrastructure thresholds.`;
  }

  return `**Strategic Recommendation — ${stepName} (${stepId} · ${year}):**\n- **Target Focus:** ${assetName} (${assetId})\n- **Active Overlays:** ${activeLayer || 'Executive KPIs & Infrastructure Registry'}\n- **Diagnosis:** Multi-spectral Earth Observation (Sentinel-2 / CHIRPS / MODIS) flags compounding drought and peak thermal load stress across Botswana's South-East and Central corridors.\n- **Intervention:** Deploy targeted resilience CapEx — hybrid solar microgrids, smart pressure telemetry, and green-bond adaptation buffers — to lift asset readiness above 88/100.`;
}

async function startServer() {
  const app = express();
  app.use(express.json());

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
