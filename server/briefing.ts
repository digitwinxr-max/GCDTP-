import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import { listPolygonRiskDates, listPolygonRisks } from './db.ts';
import { getGeoCatalog } from './geoCatalog.ts';
import type { OverviewPayload, PolygonLayerId, PolygonRiskRecord } from '../src/types/gcdtp.ts';

export interface BriefingPolygonContext {
  layer: PolygonLayerId | 'asset-footprints' | 'destine-era5-grid' | 'chirps-rainfall';
  polygonId: string;
  title?: string;
  date?: string;
}

export interface BriefingRequestInput {
  selectedAssetId?: string;
  polygon?: BriefingPolygonContext;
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

function resolvePolygonRow(polygon: BriefingPolygonContext): PolygonRiskRecord | null {
  if (
    polygon.layer === 'asset-footprints' ||
    polygon.layer === 'destine-era5-grid' ||
    polygon.layer === 'chirps-rainfall'
  ) {
    return null;
  }
  const queryLayer: PolygonLayerId = polygon.layer === 'h3-res5' ? 'h3-res4' : polygon.layer;
  const dates = listPolygonRiskDates(queryLayer);
  if (dates.length === 0) return null;

  const todayStr = new Date().toISOString().slice(0, 10);
  const targetDate =
    polygon.date && dates.includes(polygon.date)
      ? polygon.date
      : dates.includes(todayStr)
      ? todayStr
      : dates[dates.length - 1];

  const rows = listPolygonRisks(queryLayer, targetDate);
  if (polygon.layer === 'h3-res5') {
    const cell = getGeoCatalog().h3Res5.find((c) => c.polygonId === polygon.polygonId);
    const parentRow = cell?.parentH3Res4 ? rows.find((r) => r.polygonId === cell.parentH3Res4) : null;
    if (!parentRow) return null;
    return {
      ...parentRow,
      polygonId: polygon.polygonId,
      layer: 'h3-res5',
      source: `${parentRow.source} (parent H3 res-4)`,
    };
  }
  return rows.find((r) => r.polygonId === polygon.polygonId) ?? null;
}

export function buildGroundedFacts(
  overview: OverviewPayload,
  selectedAssetId?: string,
  polygon?: BriefingPolygonContext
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

  if (polygon) {
    if (polygon.layer === 'asset-footprints') {
      const fpAsset = overview.assets.find((a) => a.id === polygon.polygonId);
      const fpScore = fpAsset ? overview.latestScores[fpAsset.id] : undefined;
      if (fpAsset && fpScore) {
        facts.push(
          `Focused footprint ${fpAsset.id} (${fpAsset.name}): composite risk ${fpScore.compositeRisk}/100 (${fpScore.riskLevel}), flood ${fpScore.floodIndex}, drought ${fpScore.droughtIndex}, heat ${fpScore.heatIndex}.`
        );
      }
    } else {
      const row = resolvePolygonRow(polygon);
      if (row) {
        const label = polygon.title && polygon.title !== polygon.polygonId ? `${polygon.title} (${polygon.polygonId})` : polygon.polygonId;
        facts.push(
          `Focused ${polygon.layer} polygon ${label} on ${row.date}: composite ${row.composite}/100, flood ${row.flood}, drought ${row.drought}, heat ${row.heat}, rain ${row.precipMm ?? 'n/a'} mm, max temp ${row.tempMaxC ?? 'n/a'} °C, ERA5 anomaly ${row.anomalyC ?? 'n/a'} °C, SPI ${row.spi ?? 'n/a'}, soil moisture ${row.soilMoisture ?? 'n/a'}, source ${row.source} (fetched ${row.fetchedAt}).`
        );
      } else {
        facts.push(
          `Focused ${polygon.layer} polygon ${polygon.title || polygon.polygonId}: no polygon_risk DB row found for this footprint.`
        );
      }
    }
  }

  const effectiveAssetId =
    selectedAssetId ?? (polygon?.layer === 'asset-footprints' ? polygon.polygonId : undefined);
  const target = effectiveAssetId
    ? overview.assets.find((a) => a.id === effectiveAssetId)
    : !polygon
    ? scoredAssets[0]?.asset
    : undefined;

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
        `Latest observation (${latestObs.date}, source ${latestObs.source}, fetched ${latestObs.fetchedAt}): precip ${latestObs.precipMm ?? 'n/a'} mm, max temp ${latestObs.tempMaxC ?? 'n/a'} °C, ET0 ${latestObs.et0Mm ?? 'n/a'} mm.`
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

function formatBriefingFocus(input: BriefingRequestInput): string {
  if (input.selectedAssetId) return `Asset ${input.selectedAssetId}`;
  if (input.polygon) {
    const title = input.polygon.title && input.polygon.title !== input.polygon.polygonId
      ? `${input.polygon.title} (${input.polygon.polygonId})`
      : input.polygon.polygonId;
    return `${input.polygon.layer} cell/polygon ${title}`;
  }
  return 'Botswana Portfolio';
}

export function buildRulesFallbackBriefing(
  facts: string[],
  input: BriefingRequestInput,
  toolActions?: BriefingToolAction[]
): string {
  const focus = formatBriefingFocus(input);
  const questionNote = input.question ? ` Operator question: "${input.question}".` : '';
  const toolNote =
    toolActions && toolActions.length > 0
      ? ` Map/twin actions triggered: ${toolActions.map((t) => `${t.name}(${JSON.stringify(t.args)})`).join(', ')}.`
      : '';

  return [
    `SITUATION: Operational climate resilience briefing for ${focus}.${questionNote} ${facts.slice(0, 3).join(' ')}${toolNote}`,
    `DECISION: Prioritize preventive inspection and operational buffering on the highest-scoring hazard indices listed in the verified facts below.`,
    `ACTIONS: (1) Review 7-day forecast trajectory in Telemetry & Insights; (2) Confirm asset sensitivity thresholds in Data Integration; (3) Stress-test runoff and thermal margins in Simulation Lab.`,
  ].join('\n\n');
}

const transientModelCooldownUntil = new Map<string, number>();
const MODEL_COOLDOWN_MS = 120_000;

async function invokeGeminiBriefingModel(
  ai: GoogleGenAI,
  model: string,
  prompt: string,
  hasQuestion: boolean,
  timeoutMs = 15000
) {
  const isLite = model.includes('flash-lite');
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          abortSignal: controller.signal,
          ...(!isLite ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          ...(hasQuestion
            ? {
                tools: [{ functionDeclarations: ADVISOR_FUNCTION_DECLARATIONS }],
              }
            : {}),
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Gemini briefing request timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs)
      ),
    ]);
  } finally {
    clearTimeout(tid);
  }
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timed out|abort|fetch failed|ECONNRESET)/i.test(msg);
}

export async function generateGroundedBriefing(
  overview: OverviewPayload,
  input: BriefingRequestInput
): Promise<BriefingResult> {
  const facts = buildGroundedFacts(overview, input.selectedAssetId, input.polygon);
  const generatedAt = new Date().toISOString();
  const apiKey = process.env.GEMINI_API_KEY;
  const preferredModel = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const fallbackModel = preferredModel === 'gemini-3.5-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite';
  const heuristicActions = inferToolActionsFromQuestion(input.question);
  const focusLabel = formatBriefingFocus(input);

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
      `Target focus: ${focusLabel}`,
      `Active map layers: ${(input.activeLayers || []).join(', ') || 'None'}`,
      input.question
        ? `Operator question: ${input.question} (You may call flyTo, toggleLayers, setDemoMode, or runSimulation tools ONLY when the operator explicitly asks to navigate, change map layers/demos, or run a simulation, and still include the SITUATION/DECISION/ACTIONS text response.)`
        : '',
      'Grounded verified facts (cite ONLY numbers from these facts, never invent metrics):',
      ...facts.map((f) => `- ${f}`),
      'Respond in <= 170 words structured strictly with three headings: SITUATION, DECISION, ACTIONS.',
    ]
      .filter(Boolean)
      .join('\n');

    const nowMs = Date.now();
    const preferredCoolingDown = (transientModelCooldownUntil.get(preferredModel) ?? 0) > nowMs;
    const candidateModels = preferredCoolingDown ? [fallbackModel, preferredModel] : [preferredModel, fallbackModel];

    let usedModel = candidateModels[0];
    let response;
    let lastErr: unknown;

    for (const candidate of candidateModels) {
      usedModel = candidate;
      const timeoutMs = candidate === fallbackModel ? 16000 : 10000;
      try {
        response = await invokeGeminiBriefingModel(ai, candidate, prompt, Boolean(input.question), timeoutMs);
        transientModelCooldownUntil.delete(candidate);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientGeminiError(err)) {
          throw err;
        }
        transientModelCooldownUntil.set(candidate, Date.now() + MODEL_COOLDOWN_MS);
      }
    }

    if (!response) {
      throw lastErr instanceof Error ? lastErr : new Error('Gemini briefing unavailable');
    }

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
        model: usedModel,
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
