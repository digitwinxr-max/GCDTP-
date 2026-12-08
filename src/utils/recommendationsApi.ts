export type BriefingSource = 'gemini' | 'rules';

export interface GroundedBriefingRequest {
  stageId: string;
  stageName: string;
  selectedAssetId?: string;
  activeLayers: string[];
  question?: string;
}

export interface GroundedBriefingResponse {
  report: string;
  source: BriefingSource;
  model: string;
  facts: string[];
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
    generatedAt: data.generatedAt || new Date().toISOString(),
  };
}
