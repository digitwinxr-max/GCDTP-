export type RecommendationSource = 'gemini' | 'fallback';

export interface RecommendationRequest {
  stepId: string;
  stepName: string;
  activeLayer: string;
  extraContext: Record<string, unknown>;
}

export interface RecommendationResponse {
  report: string;
  source: RecommendationSource;
}

export async function requestRecommendation(
  payload: RecommendationRequest
): Promise<RecommendationResponse> {
  const res = await fetch('/api/recommendations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Advisor service returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as { report?: string; source?: string };
  return {
    report: data.report || 'No briefing compiled.',
    source: data.source === 'gemini' ? 'gemini' : 'fallback',
  };
}
