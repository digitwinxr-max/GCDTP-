import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type { OverviewPayload } from '../src/types/gcdtp.ts';

export interface BriefingRequestInput {
  stageId?: string;
  stageName?: string;
  selectedAssetId?: string;
  activeLayers?: string[];
  question?: string;
}

export interface BriefingToolAction {
  name: 'flyTo' | 'toggleLayers' | 'setDemoMode' | 'runSimulation';
  args: Record<string, unknown>;
}

export interface BriefingResult {
  report: string;
  source: 'gemini' | 'rules';
  model: string;
  facts: string[];
  toolActions?: BriefingToolAction[];
  generatedAt: string;
}

const ADVISOR_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'flyTo',
    description:
      'Focus the 3D globe camera on a Botswana infrastructure asset ID (e.g. ENG-001, WAT-002, URB-003, ECO-008) or geographic area (botswana, gaborone-dam, notwane, okavango).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: {
          type: Type.STRING,
          description: 'Asset ID or region key such as WAT-002, ENG-001, ECO-008, gaborone-dam, notwane, or botswana.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'toggleLayers',
    description:
      'Enable or disable 3D geospatial risk layers on the map (h3-drought, catchments-flood, rivers-hydrorivers, h3-heat-anomaly, adm1-choropleth, asset-footprints).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        enable: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Layer IDs to enable on the 3D map.',
        },
        disable: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Layer IDs to disable on the 3D map.',
        },
      },
    },
  },
  {
    name: 'setDemoMode',
    description:
      'Switch the interactive Command Centre live demo preset mode.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description: "One of: 'none', 'drought-hex', 'catchment-flood', 'heat-anomaly'.",
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'runSimulation',
    description:
      'Run a climate stress scenario across the portfolio when the operator requests a what-if simulation (e.g. storm, drought, or heatwave).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Short scenario title.' },
        rainMmPerDay: { type: Type.NUMBER, description: 'Daily rainfall in mm/day (0..150).' },
        tempDeltaC: { type: Type.NUMBER, description: 'Temperature anomaly in deg C (-3..+10).' },
        durationDays: { type: Type.NUMBER, description: 'Event duration in days (1..30).' },
        horizonDays: { type: Type.NUMBER, description: 'Forecast horizon in days (7..60).' },
      },
      required: ['rainMmPerDay', 'tempDeltaC', 'durationDays', 'horizonDays'],
    },
  },
];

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

function inferToolActionsFromQuestion(question?: string): BriefingToolAction[] {
  if (!question) return [];
  const q = question.toLowerCase();
  const actions: BriefingToolAction[] = [];

  if (/(gaborone dam|wat-002)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'WAT-002' } });
  } else if (/(morupule|eng-001)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'ENG-001' } });
  } else if (/(okavango|maun|eco-008)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'ECO-008' } });
  } else if (/(jwaneng|min-006)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'MIN-006' } });
  } else if (/(orapa|min-007)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'MIN-007' } });
  } else if (/(kazungula|trn-010)/i.test(q)) {
    actions.push({ name: 'flyTo', args: { target: 'TRN-010' } });
  }

  if (/(show|open|switch|activate|demo).*(drought|hex)/i.test(q)) {
    actions.push({ name: 'setDemoMode', args: { mode: 'drought-hex' } });
  } else if (/(show|open|switch|activate|demo).*(catchment|flood|river)/i.test(q)) {
    actions.push({ name: 'setDemoMode', args: { mode: 'catchment-flood' } });
  } else if (/(show|open|switch|activate|demo).*(heat|anomaly|thermal)/i.test(q)) {
    actions.push({ name: 'setDemoMode', args: { mode: 'heat-anomaly' } });
  }

  if (/(simulat|run|what if).*(no rain|30 day|drought)/i.test(q)) {
    actions.push({
      name: 'runSimulation',
      args: { name: 'AI Advisor: No rain 30d', rainMmPerDay: 0, tempDeltaC: 2, durationDays: 30, horizonDays: 30 },
    });
  } else if (/(simulat|run|what if).*(storm|55\s*mm|flood)/i.test(q)) {
    actions.push({
      name: 'runSimulation',
      args: { name: 'AI Advisor: Storm 55mm x 3d', rainMmPerDay: 55, tempDeltaC: 0, durationDays: 3, horizonDays: 14 },
    });
  } else if (/(simulat|run|what if).*(heatwave|\+7|7\s*c)/i.test(q)) {
    actions.push({
      name: 'runSimulation',
      args: { name: 'AI Advisor: Heatwave +7C x 7d', rainMmPerDay: 0, tempDeltaC: 7, durationDays: 7, horizonDays: 14 },
    });
  }

  return actions;
}

export function buildRulesFallbackBriefing(
  facts: string[],
  input: BriefingRequestInput,
  toolActions?: BriefingToolAction[]
): string {
  const stageLabel = `${input.stageId || 'STEP-001'} (${input.stageName || 'Situation'})`;
  const focus = input.selectedAssetId || 'Botswana Portfolio';
  const questionNote = input.question ? ` Operator question: "${input.question}".` : '';
  const toolNote =
    toolActions && toolActions.length > 0
      ? ` Map/twin actions triggered: ${toolActions.map((t) => `${t.name}(${JSON.stringify(t.args)})`).join(', ')}.`
      : '';

  return [
    `SITUATION: ${stageLabel} assessment for ${focus}.${questionNote} ${facts.slice(0, 2).join(' ')}${toolNote}`,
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
  const heuristicActions = inferToolActionsFromQuestion(input.question);

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      report: buildRulesFallbackBriefing(facts, input, heuristicActions),
      source: 'rules',
      model: 'deterministic-rules',
      facts,
      toolActions: heuristicActions.length > 0 ? heuristicActions : undefined,
      generatedAt,
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const prompt = [
      'You are the DigiTwin XR — GCDTP operational resilience advisor for Botswana and SADC infrastructure.',
      `Workflow stage: ${input.stageId || 'STEP-001'} — ${input.stageName || 'Situation'}`,
      `Selected asset: ${input.selectedAssetId || 'Portfolio'}`,
      `Active map layers: ${(input.activeLayers || []).join(', ') || 'None'}`,
      input.question
        ? `Operator question: ${input.question} (You may call flyTo, toggleLayers, setDemoMode, or runSimulation tools ONLY when the operator explicitly asks to navigate, change map layers/demos, or run a simulation.)`
        : '',
      'Grounded verified facts (cite ONLY numbers from these facts, never invent metrics):',
      ...facts.map((f) => `- ${f}`),
      'Respond in <= 170 words structured strictly with three headings: SITUATION, DECISION, ACTIONS.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await Promise.race([
      ai.models.generateContent({
        model: preferredModel,
        contents: prompt,
        config: input.question
          ? {
              tools: [{ functionDeclarations: ADVISOR_FUNCTION_DECLARATIONS }],
            }
          : undefined,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini briefing request timed out after 12s')), 12000)
      ),
    ]);

    const toolActions: BriefingToolAction[] = [];
    if (Array.isArray(response.functionCalls)) {
      for (const call of response.functionCalls) {
        if (
          call.name === 'flyTo' ||
          call.name === 'toggleLayers' ||
          call.name === 'setDemoMode' ||
          call.name === 'runSimulation'
        ) {
          toolActions.push({
            name: call.name,
            args: (call.args as Record<string, unknown>) || {},
          });
        }
      }
    }

    const mergedActions = toolActions.length > 0 ? toolActions : heuristicActions;
    const text = response.text?.trim();
    if (text || mergedActions.length > 0) {
      return {
        report: text || buildRulesFallbackBriefing(facts, input, mergedActions),
        source: 'gemini',
        model: preferredModel,
        facts,
        toolActions: mergedActions.length > 0 ? mergedActions : undefined,
        generatedAt,
      };
    }
  } catch (err) {
    console.warn('Gemini briefing fallback:', err);
  }

  return {
    report: buildRulesFallbackBriefing(facts, input, heuristicActions),
    source: 'rules',
    model: 'deterministic-rules',
    facts,
    toolActions: heuristicActions.length > 0 ? heuristicActions : undefined,
    generatedAt,
  };
}
