import { GoogleGenAI } from '@google/genai';
import type { OverviewPayload } from '../src/types/gcdtp';

export interface BriefingRequestInput {
  stageId?: string;
  stageName?: string;
  selectedAssetId?: string;
  activeLayers?: string[];
  question?: string;
}

export interface BriefingResult {
  report: string;
  source: 'gemini' | 'rules';
  model: string;
  facts: string[];
  generatedAt: string;
}

export function buildGroundedFacts(
  overview: OverviewPayload,
  selectedAssetId?: string
): string[] {
  const facts: string[] = [];
  facts.push(
    `Portfolio sync mode: ${overview.syncMode} (last sync: ${overview.lastSyncAt ?? 'never'}, assets: ${overview.assets.length}).`
  );

  const openAlerts = overview.alerts.filter((a) => a.status !== 'resolved');
  facts.push(`Active alerts: ${openAlerts.length} open/acknowledged out of ${overview.alerts.length} total.`);

  const scoredAssets = overview.assets
    .map((a) => ({ asset: a, score: overview.latestScores[a.id] }))
    .filter((entry) => Boolean(entry.score))
    .sort((a, b) => (b.score?.compositeRisk ?? 0) - (a.score?.compositeRisk ?? 0));

  if (scoredAssets.length > 0) {
    const top = scoredAssets.slice(0, 3);
    facts.push(
      `Highest risk assets today: ${top
        .map((t) => `${t.asset.id} ${t.asset.name} (${t.score.compositeRisk}/100 ${t.score.riskLevel})`)
        .join('; ')}.`
    );
  }

  const target = selectedAssetId
    ? overview.assets.find((a) => a.id === selectedAssetId)
    : scoredAssets[0]?.asset;

  if (target) {
    const sc = overview.latestScores[target.id];
    const obsList = overview.observationsByAsset[target.id] || [];
    const pastObs = obsList.filter((o) => !o.isForecast);
    const latestObs = pastObs[pastObs.length - 1] ?? obsList[0];
    if (sc) {
      facts.push(
        `Focused asset ${target.id} (${target.name}, ${target.sector}): composite risk ${sc.compositeRisk}/100 (${sc.riskLevel}), flood ${sc.floodIndex}, drought ${sc.droughtIndex}, heat ${sc.heatIndex}, water store ${sc.waterStoreMm} mm.`
      );
    }
    if (latestObs) {
      facts.push(
        `Latest observation (${latestObs.date}, source ${latestObs.source}): precip ${latestObs.precipMm ?? 'n/a'} mm, max temp ${latestObs.tempMaxC ?? 'n/a'} °C, ET0 ${latestObs.et0Mm ?? 'n/a'} mm.`
      );
    }
  }

  return facts;
}

export function buildRulesFallbackBriefing(
  facts: string[],
  input: BriefingRequestInput
): string {
  const stageLabel = `${input.stageId || 'STEP-001'} (${input.stageName || 'Situation'})`;
  const focus = input.selectedAssetId || 'Botswana Portfolio';
  const questionNote = input.question ? ` Operator question: "${input.question}".` : '';

  return [
    `SITUATION: ${stageLabel} assessment for ${focus}.${questionNote} ${facts.slice(0, 2).join(' ')}`,
    `DECISION: Prioritize preventive inspection and operational buffering on the highest-scoring assets listed in the verified facts below.`,
    `ACTIONS: (1) Review 7-day forecast trajectory in Telemetry & Insights; (2) Confirm asset sensitivity thresholds in Data Integration; (3) Stress-test runoff and thermal margins in Simulation Lab.`,
  ].join('\n\n');
}

export async function generateGroundedBriefing(
  overview: OverviewPayload,
  input: BriefingRequestInput
): Promise<BriefingResult> {
  const facts = buildGroundedFacts(overview, input.selectedAssetId);
  const generatedAt = new Date().toISOString();
  const apiKey = process.env.GEMINI_API_KEY;
  const preferredModel = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      report: buildRulesFallbackBriefing(facts, input),
      source: 'rules',
      model: 'deterministic-rules',
      facts,
      generatedAt,
    };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const prompt = [
      'You are the DigiTwin XR — GCDTP operational resilience advisor for Botswana and SADC infrastructure.',
      `Workflow stage: ${input.stageId || 'STEP-001'} — ${input.stageName || 'Situation'}`,
      `Selected asset: ${input.selectedAssetId || 'Portfolio'}`,
      `Active map layers: ${(input.activeLayers || []).join(', ') || 'None'}`,
      input.question ? `Operator question: ${input.question}` : '',
      'Grounded verified facts (cite ONLY numbers from these facts, never invent metrics):',
      ...facts.map((f) => `- ${f}`),
      'Respond in <= 170 words structured strictly with three headings: SITUATION, DECISION, ACTIONS.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: preferredModel,
      contents: prompt,
    });

    const text = response.text?.trim();
    if (text) {
      return {
        report: text,
        source: 'gemini',
        model: preferredModel,
        facts,
        generatedAt,
      };
    }
  } catch (err) {
    console.warn('Gemini briefing fallback:', err);
  }

  return {
    report: buildRulesFallbackBriefing(facts, input),
    source: 'rules',
    model: 'deterministic-rules',
    facts,
    generatedAt,
  };
}
