import type { PolygonLayerId } from '../types/gcdtp';

export type BriefingSource = 'gemini' | 'rules';

export interface BriefingToolAction {
  name: 'flyTo' | 'toggleLayers' | 'setDemoMode' | 'runSimulation';
  args: Record<string, unknown>;
}

export interface GroundedBriefingRequest {
  selectedAssetId?: string;
  polygon?: {
    layer: PolygonLayerId | 'asset-footprints' | 'destine-era5-grid' | 'chirps-rainfall';
    polygonId: string;
    title?: string;
    date?: string;
  };
  activeLayers: string[];
  question?: string;
}

export interface GroundedBriefingResponse {
  report: string;
  source: BriefingSource;
  model: string;
  facts: string[];
  toolActions?: BriefingToolAction[];
  generatedAt: string;
}

export async function requestGroundedBriefing(
  payload: GroundedBriefingRequest
): Promise<GroundedBriefingResponse> {
  const res = await fetch('/api/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Briefing service returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as Partial<GroundedBriefingResponse>;
  return {
    report: data.report || 'No briefing compiled.',
    source: data.source === 'gemini' ? 'gemini' : 'rules',
    model: data.model || 'deterministic-rules',
    facts: Array.isArray(data.facts) ? data.facts : [],
    toolActions: Array.isArray(data.toolActions) ? data.toolActions : undefined,
    generatedAt: data.generatedAt || new Date().toISOString(),
  };
}
