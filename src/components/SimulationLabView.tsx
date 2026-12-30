import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  Globe,
  History,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  Sliders,
  Square,
} from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CLASSIFICATION_META,
  SCENARIO_CATEGORIES,
  buildScenarioCsv,
  computeScenarioAbDelta,
  computeStressPreviewScore,
  getScenarioCategory,
  haversineKm,
  resolveScenarioOutputClassification,
  type ColorRampId,
  type ScenarioAssetImpactRow,
  type ScenarioCategoryDefinition,
  type ScenarioCategoryId,
} from '../data/simulationScenarios';
import type {
  AssetRecord,
  AssetScenarioAssumptionPayload,
  ChirpsRainfallAnalyticsPayload,
  DestineEra5ClimatePayload,
  DestineEra5GridPayload,
  DestineTerrainAnalysisPayload,
  GaboroneNotwaneHydroStatus,
  OverviewPayload,
  SectorAnalysisPayload,
  SectorId,
  SimulationRunRecord,
  TwinAsset,
} from '../types/gcdtp';
import type { ExternalLayerRequest } from './CesiumGlobe';
import { SectionInfoButton } from './SectionInfoButton';
import { SectorIntelligenceWorkspace } from './SectorIntelligenceWorkspace';
import { SimulationScenarioMap, type SpatialCellOverlay } from './SimulationScenarioMap';

export type SimulationWorkspaceMode = 'stress' | SectorId;

export interface StressPresetRequest {
  nonce: number;
  source: string;
  scope?: 'portfolio' | 'asset';
  targetAssetId?: string;
  sector?: SectorId;
  lat?: number;
  lon?: number;
  compatibleVariables?: string[];
  baseline?: AssetScenarioAssumptionPayload['baseline'];
  methodology?: string;
  limitations?: string[];
  preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  };
}

interface SimulationLabViewProps {
  assets: TwinAsset[];
  selectedAsset: AssetRecord | null;
  overview?: OverviewPayload | null;
  activeRun: SimulationRunRecord | null;
  dayIndex: number;
  onChangeActiveRun: (run: SimulationRunRecord | null) => void;
  onChangeDayIndex: (day: number) => void;
  onFocusAssetOnGlobe: (assetId: string) => void;
  onHighlightNativeGridCell?: (
    bounds: [number, number, number, number],
    label: string,
    subtitle?: string
  ) => void;
  onActivateGlobeLayer?: (request: Omit<ExternalLayerRequest, 'nonce'>) => void;
  onOpenSectorIntelligence?: (sector: SectorId) => void;
  onModeChange?: (mode: SimulationWorkspaceMode) => void;
  onCategoryChange?: (category: ScenarioCategoryDefinition) => void;
  onAssetChange?: (assetId: string) => void;
  stressPresetRequest?: StressPresetRequest | null;
  externalCategoryRequest?: { categoryId: ScenarioCategoryId; nonce: number } | null;
  docked?: boolean;
}

const PRESETS = [
  { id: 'flood', label: 'Flood: 55 mm/d × 3d', rainMm: 55, tempDelta: 0, durationDays: 3, horizonDays: 14 },
  { id: 'drought', label: 'Drought: 0 mm/d × 30d, +2°C', rainMm: 0, tempDelta: 2, durationDays: 30, horizonDays: 30 },
  { id: 'heatwave', label: 'Heatwave: +7°C × 7d', rainMm: 0, tempDelta: 7, durationDays: 7, horizonDays: 14 },
] as const;

const CMIP6_MODELS = [
  'EC-Earth3-CC',
  'DKRZ-MPI-ESM1-2-HR',
  'NCC-NorESM2-MM',
  'IPSL-CM6A-LR',
  'CMCC-CM2-SR5',
  'NCAR-CESM2',
];

const SSP_OPTIONS = [
  { id: 'ssp126', label: 'SSP1-2.6 (Low)' },
  { id: 'ssp245', label: 'SSP2-4.5 (Moderate)' },
  { id: 'ssp370', label: 'SSP3-7.0 (High)' },
  { id: 'ssp585', label: 'SSP5-8.5 (Very High)' },
];

function classifyRiskStatus(val: number, highThreshold = 60, critThreshold = 80): ScenarioAssetImpactRow['status'] {
  if (val >= critThreshold) return 'critical';
  if (val >= highThreshold) return 'high';
  if (val >= highThreshold * 0.55) return 'moderate';
  return 'low';
}

export const SimulationLabView: React.FC<SimulationLabViewProps> = ({
  assets,
  selectedAsset,
  overview = null,
  activeRun,
  dayIndex,
  onChangeActiveRun,
  onChangeDayIndex,
  onFocusAssetOnGlobe,
  onHighlightNativeGridCell,
  onActivateGlobeLayer,
  onOpenSectorIntelligence,
  onModeChange,
  onCategoryChange,
  onAssetChange,
  stressPresetRequest = null,
  externalCategoryRequest = null,
  docked = false,
}) => {
  const [categoryId, setCategoryId] = useState<ScenarioCategoryId>('stress-sim');
  const [workspaceMode, setWorkspaceMode] = useState<SimulationWorkspaceMode>('stress');
  const [showEmbeddedSector, setShowEmbeddedSector] = useState(false);

  const category = useMemo(() => getScenarioCategory(categoryId), [categoryId]);
  const [datasetId, setDatasetId] = useState<string>(category.datasetOptions[0].id);
  const [rampId, setRampId] = useState<ColorRampId>(category.defaultRamp);
  const [compareMode, setCompareMode] = useState<'none' | 'before-after' | 'ab'>('none');
  const [beforeAfterSplitPct, setBeforeAfterSplitPct] = useState(50);

  // Geographic & asset scope
  const [targetScope, setTargetScope] = useState<'portfolio' | 'asset'>('portfolio');
  const [targetAssetId, setTargetAssetId] = useState<string>(
    selectedAsset?.asset.id ?? assets[0]?.id ?? 'WAT-002'
  );

  // Category parameters
  const [rainMm, setRainMm] = useState(55);
  const [tempDelta, setTempDelta] = useState(0);
  const [durationDays, setDurationDays] = useState(3);
  const [horizonDays, setHorizonDays] = useState(14);
  // Scenario B parameters for A/B comparison
  const [rainMmB, setRainMmB] = useState(15);
  const [tempDeltaB, setTempDeltaB] = useState(3.5);

  // CHIRPS / Hydrology / ERA5 / Wildfire / Terrain / Solar / Agri / CMIP6 / Ensemble controls
  const [chirpsDays, setChirpsDays] = useState<14 | 21 | 30>(30);
  const [precipScalePct, setPrecipScalePct] = useState<number>(0);
  const [hydroMultiplier, setHydroMultiplier] = useState<number>(1.5);
  const [era5TempOffset, setEra5TempOffset] = useState<number>(1.5);
  const [fireBufferKm, setFireBufferKm] = useState<number>(60);
  const [slopeThresholdDeg, setSlopeThresholdDeg] = useState<number>(4);
  const [solarDeratePct, setSolarDeratePct] = useState<number>(-8);
  const [agriDrySpellDays, setAgriDrySpellDays] = useState<number>(14);
  const [cmip6Model, setCmip6Model] = useState<string>('EC-Earth3-CC');
  const [cmip6SspA, setCmip6SspA] = useState<string>('ssp245');
  const [cmip6SspB, setCmip6SspB] = useState<string>('ssp585');
  const [cmip6Horizon, setCmip6Horizon] = useState<'near' | 'mid' | 'late'>('mid');
  const [ensemblePercentile, setEnsemblePercentile] = useState<'p10' | 'p50' | 'p90'>('p50');

  // Playback & timeline scrubber
  const [playing, setPlaying] = useState(false);
  const [stepCursor, setStepCursor] = useState(0);

  // Async state & AbortController
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [propagatedAssetContext, setPropagatedAssetContext] =
    useState<StressPresetRequest | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Live endpoint payloads
  const [history, setHistory] = useState<SimulationRunRecord[]>([]);
  const [chirpsData, setChirpsData] = useState<ChirpsRainfallAnalyticsPayload | null>(null);
  const [hydroStatus, setHydroStatus] = useState<GaboroneNotwaneHydroStatus | null>(null);
  const [era5Grid, setEra5Grid] = useState<DestineEra5GridPayload | null>(null);
  const [era5Site, setEra5Site] = useState<DestineEra5ClimatePayload | null>(null);
  const [terrainData, setTerrainData] = useState<DestineTerrainAnalysisPayload | null>(null);
  const [sectorPayload, setSectorPayload] = useState<SectorAnalysisPayload | null>(null);
  const [ensemblePayload, setEnsemblePayload] = useState<
    Array<{
      assetId: string;
      assetName: string;
      days: Array<{ date: string; p10Mm: number; p50Mm: number; p90Mm: number; tempP50C: number; tempP90C: number }>;
    }>
  >([]);

  // Sync external selected asset into simulator target asset
  useEffect(() => {
    if (selectedAsset?.asset.id) {
      setTargetAssetId(selectedAsset.asset.id);
    }
  }, [selectedAsset?.asset.id]);

  // Sync category defaults when category changes
  useEffect(() => {
    setDatasetId(category.datasetOptions[0]?.id ?? '');
    setRampId(category.defaultRamp);
    if (category.id === 'infrastructure') {
      setCompareMode('ab');
    } else if (!category.supportsAbComparison && compareMode === 'ab') {
      setCompareMode('none');
    }
    onCategoryChange?.(category);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  // Sync external category jump requests (from Data Integration capability cards)
  const lastExtCatNonce = useRef<number>(0);
  useEffect(() => {
    if (!externalCategoryRequest || externalCategoryRequest.nonce === lastExtCatNonce.current) return;
    lastExtCatNonce.current = externalCategoryRequest.nonce;
    setShowEmbeddedSector(false);
    setCategoryId(externalCategoryRequest.categoryId);
    setStepCursor(0);
  }, [externalCategoryRequest]);

  // Fetch persisted simulation history once
  useEffect(() => {
    let mounted = true;
    fetch('/api/simulate')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { runs?: SimulationRunRecord[] } | null) => {
        if (!mounted || !Array.isArray(data?.runs)) return;
        setHistory(data.runs);
        if (!activeRun && data.runs.length > 0) {
          onChangeActiveRun(data.runs[0]);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancelRunning = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRunning(false);
    setStatusNotice('Scenario request cancelled.');
  }, []);

  const runCategoryScenario = useCallback(
    async (opts?: {
      forceRefresh?: boolean;
      stressOverride?: {
        name?: string;
        rainMm: number;
        tempDelta: number;
        durationDays: number;
        horizonDays: number;
        scope?: 'portfolio' | 'asset';
        targetAssetId?: string;
      };
    }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setRunning(true);
      setError(null);
      setStatusNotice(null);

      try {
        if (categoryId === 'stress-sim' || categoryId === 'infrastructure') {
          const p = opts?.stressOverride ?? { rainMm, tempDelta, durationDays, horizonDays };
          const effectiveScope = opts?.stressOverride?.scope ?? targetScope;
          const effectiveAssetId =
            effectiveScope === 'asset'
              ? opts?.stressOverride?.targetAssetId ?? targetAssetId
              : undefined;
          const res = await fetch('/api/simulate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              name:
                p.name ||
                `${effectiveScope === 'asset' ? effectiveAssetId : 'Portfolio'} · ${p.rainMm} mm/d · ${p.tempDelta >= 0 ? `+${p.tempDelta}` : p.tempDelta}°C · ${p.durationDays}d`,
              scope: effectiveScope,
              targetAssetId: effectiveAssetId,
              rainMmPerDay: p.rainMm,
              tempDeltaC: p.tempDelta,
              durationDays: p.durationDays,
              horizonDays: p.horizonDays,
            }),
          });
          if (!res.ok) throw new Error(`Simulation endpoint returned HTTP ${res.status}`);
          const data = (await res.json()) as { run?: SimulationRunRecord };
          if (data.run) {
            onChangeActiveRun(data.run);
            onChangeDayIndex(0);
            setStepCursor(0);
            setHistory((prev) => [data.run!, ...prev.filter((r) => r.id !== data.run!.id)].slice(0, 20));
            setStatusNotice(`Executed scenario "${data.run.name}" against /api/simulate.`);
          }
        } else if (categoryId === 'precipitation') {
          const res = await fetch(
            `/api/chirps/rainfall?assetId=${encodeURIComponent(targetAssetId)}&days=${chirpsDays}`,
            { signal: ctrl.signal }
          );
          if (!res.ok) throw new Error(`CHIRPS endpoint returned HTTP ${res.status}`);
          const json = (await res.json()) as ChirpsRainfallAnalyticsPayload;
          setChirpsData(json);
          setStatusNotice(`Loaded live CHIRPS ${json.datasetVersion ?? 'v2.0'} observations (${json.latestDailyDate || json.latestMonth || 'latest'}).`);
        } else if (categoryId === 'hydrology') {
          const res = await fetch('/api/hydro/gaborone-notwane', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({ wofsAoiId: 'dea-wb-ked7m5wwuf' }),
          });
          if (!res.ok) throw new Error(`Hydrology endpoint returned HTTP ${res.status}`);
          const json = (await res.json()) as GaboroneNotwaneHydroStatus;
          setHydroStatus(json);
          setStatusNotice('Loaded Gaborone–Notwane catchment discharge & WOfS surface water.');
        } else if (categoryId === 'climate-reanalysis') {
          const [gridRes, siteRes] = await Promise.all([
            fetch(`/api/destine/grid${opts?.forceRefresh ? '?refresh=1' : ''}`, { signal: ctrl.signal }),
            fetch(
              `/api/destine/climate?assetId=${encodeURIComponent(targetAssetId)}${opts?.forceRefresh ? '&refresh=1' : ''}`,
              { signal: ctrl.signal }
            ),
          ]);
          if (!gridRes.ok) throw new Error(`ERA5 grid returned HTTP ${gridRes.status}`);
          if (!siteRes.ok) throw new Error(`ERA5 site climate returned HTTP ${siteRes.status}`);
          const [gJson, sJson] = (await Promise.all([gridRes.json(), siteRes.json()])) as [
            DestineEra5GridPayload,
            DestineEra5ClimatePayload,
          ];
          setEra5Grid(gJson);
          setEra5Site(sJson);
          setStatusNotice(`Loaded ERA5-Land ${gJson.cellCount}-cell Botswana grid & ${targetAssetId} climatology.`);
        } else if (categoryId === 'wildfire') {
          setStatusNotice(
            `Evaluating ${overview?.fireHotspots?.length ?? 0} live thermal hotspots within ${fireBufferKm} km buffer.`
          );
        } else if (categoryId === 'terrain') {
          const res = await fetch(
            `/api/destine/terrain?assetId=${encodeURIComponent(targetAssetId)}${opts?.forceRefresh ? '&refresh=1' : ''}`,
            { signal: ctrl.signal }
          );
          if (!res.ok) throw new Error(`Terrain endpoint returned HTTP ${res.status}`);
          const json = (await res.json()) as DestineTerrainAnalysisPayload;
          setTerrainData(json);
          setStatusNotice(`Loaded Copernicus GLO-90 DSM patch (${json.gridSize}×${json.gridSize}) for ${targetAssetId}.`);
        } else if (categoryId === 'solar-wind' || categoryId === 'agriculture' || categoryId === 'cmip6-projections') {
          const sectorTarget: SectorId =
            categoryId === 'solar-wind'
              ? 'energy'
              : categoryId === 'agriculture'
              ? 'agriculture'
              : 'water';
          const qs = new URLSearchParams({
            assetId: targetAssetId,
            model: cmip6Model,
            ssp: cmip6SspA,
            ensemble: '1',
          });
          if (opts?.forceRefresh) qs.set('refresh', '1');
          const res = await fetch(`/api/destine/sector/${sectorTarget}?${qs.toString()}`, {
            signal: ctrl.signal,
          });
          if (!res.ok) throw new Error(`Sector analysis returned HTTP ${res.status}`);
          const json = (await res.json()) as SectorAnalysisPayload;
          setSectorPayload(json);
          if (categoryId === 'agriculture') {
            const cRes = await fetch(
              `/api/chirps/rainfall?assetId=${encodeURIComponent(targetAssetId)}&days=${chirpsDays}`,
              { signal: ctrl.signal }
            );
            if (cRes.ok) {
              setChirpsData((await cRes.json()) as ChirpsRainfallAnalyticsPayload);
            }
          }
          if (categoryId === 'cmip6-projections' && json.cmip6?.nativeGridCellBounds) {
            onHighlightNativeGridCell?.(
              json.cmip6.nativeGridCellBounds,
              `${json.cmip6.modelId} (${json.cmip6.nativeResolution})`,
              `${targetAssetId} · ${json.cmip6.ssp.toUpperCase()}`
            );
          }
          setStatusNotice(`Loaded ${json.sectorTitle} scenario data for ${targetAssetId}.`);
        } else if (categoryId === 'ensemble-forecast') {
          const targetList = targetScope === 'asset' ? assets.filter((a) => a.id === targetAssetId) : assets.slice(0, 6);
          const results = await Promise.all(
            targetList.map(async (a) => {
              const r = await fetch(`/api/ensemble?assetId=${encodeURIComponent(a.id)}`, {
                signal: ctrl.signal,
              });
              if (!r.ok) return null;
              const j = (await r.json()) as {
                days?: Array<{
                  date: string;
                  precipP10: number;
                  precipP50: number;
                  precipP90: number;
                  tempP50: number;
                  tempP90: number;
                }>;
              };
              return {
                assetId: a.id,
                assetName: a.name,
                days: (j.days ?? []).map((d) => ({
                  date: d.date,
                  p10Mm: d.precipP10,
                  p50Mm: d.precipP50,
                  p90Mm: d.precipP90,
                  tempP50C: d.tempP50,
                  tempP90C: d.tempP90,
                })),
              };
            })
          );
          const valid = results.filter((x): x is NonNullable<typeof x> => Boolean(x));
          setEnsemblePayload(valid);
          setStatusNotice(`Loaded 40-member weather ensemble spread across ${valid.length} asset(s).`);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Scenario execution failed.');
      } finally {
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          setRunning(false);
        }
      }
    },
    [
      categoryId,
      rainMm,
      tempDelta,
      durationDays,
      horizonDays,
      targetScope,
      targetAssetId,
      chirpsDays,
      overview?.fireHotspots?.length,
      fireBufferKm,
      cmip6Model,
      cmip6SspA,
      assets,
      onChangeActiveRun,
      onChangeDayIndex,
      onHighlightNativeGridCell,
    ]
  );

  // Trigger initial data load whenever category, targetAssetId, chirpsDays, or CMIP6 settings change
  useEffect(() => {
    if (categoryId === 'stress-sim' || categoryId === 'infrastructure') {
      // Initial stress run is loaded from history; avoid auto-POST on every slider drag
      return;
    }
    void runCategoryScenario();
    return () => {
      abortRef.current?.abort();
    };
  }, [categoryId, targetAssetId, chirpsDays, cmip6Model, cmip6SspA, runCategoryScenario]);

  // Apply preset request from Sector Intelligence / Data Integration
  const appliedPresetNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!stressPresetRequest) return;
    if (appliedPresetNonce.current === stressPresetRequest.nonce) return;
    appliedPresetNonce.current = stressPresetRequest.nonce;
    const { preset } = stressPresetRequest;
    setShowEmbeddedSector(false);
    setCategoryId('stress-sim');
    setWorkspaceMode('stress');
    onModeChange?.('stress');
    if (stressPresetRequest.scope === 'asset' && stressPresetRequest.targetAssetId) {
      setTargetScope('asset');
      setTargetAssetId(stressPresetRequest.targetAssetId);
      onAssetChange?.(stressPresetRequest.targetAssetId);
      setPropagatedAssetContext(stressPresetRequest);
    } else if (stressPresetRequest.scope === 'portfolio') {
      setTargetScope('portfolio');
      setPropagatedAssetContext(null);
    }
    setRainMm(preset.rainMmPerDay);
    setTempDelta(preset.tempDeltaC);
    setDurationDays(preset.durationDays);
    setHorizonDays(preset.horizonDays);
    setStatusNotice(
      stressPresetRequest.targetAssetId
        ? `Applied ${preset.name} for ${stressPresetRequest.targetAssetId} from ${stressPresetRequest.source}.`
        : `Applied ${preset.name} from ${stressPresetRequest.source}.`
    );
    void runCategoryScenario({
      stressOverride: {
        name: preset.name,
        rainMm: preset.rainMmPerDay,
        tempDelta: preset.tempDeltaC,
        durationDays: preset.durationDays,
        horizonDays: preset.horizonDays,
        scope: stressPresetRequest.scope,
        targetAssetId: stressPresetRequest.targetAssetId,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stressPresetRequest]);

  // Compute timestep count & active timeline index across all categories
  const timelineMeta = useMemo(() => {
    if (categoryId === 'stress-sim' || categoryId === 'infrastructure') {
      const len = Math.max(1, activeRun?.params.horizonDays ?? horizonDays);
      const clamped = Math.min(dayIndex, len - 1);
      return { length: len, index: clamped, label: `Day ${clamped + 1}/${len}` };
    }
    if (categoryId === 'precipitation') {
      const len = Math.max(1, chirpsData?.dailySeries?.length ?? 14);
      const idx = Math.min(stepCursor, len - 1);
      const dt = chirpsData?.dailySeries?.[idx]?.date ?? `Step ${idx + 1}`;
      return { length: len, index: idx, label: dt };
    }
    if (categoryId === 'climate-reanalysis' || categoryId === 'solar-wind' || categoryId === 'agriculture') {
      const months =
        categoryId === 'climate-reanalysis'
          ? era5Site?.months ?? []
          : sectorPayload?.era5?.months ?? [];
      const len = Math.max(1, months.length || 12);
      const idx = Math.min(stepCursor, len - 1);
      return { length: len, index: idx, label: months[idx]?.month ?? `Month ${idx + 1}` };
    }
    if (categoryId === 'cmip6-projections') {
      const series = sectorPayload?.cmip6?.annualSeries ?? [];
      const len = Math.max(1, series.length || 10);
      const idx = Math.min(stepCursor, len - 1);
      return { length: len, index: idx, label: series[idx] ? `Year ${series[idx].year}` : `Step ${idx + 1}` };
    }
    if (categoryId === 'ensemble-forecast') {
      const days = ensemblePayload[0]?.days ?? [];
      const len = Math.max(1, days.length || 16);
      const idx = Math.min(stepCursor, len - 1);
      return { length: len, index: idx, label: days[idx]?.date ?? `Day ${idx + 1}` };
    }
    return { length: 1, index: 0, label: 'Static snapshot' };
  }, [
    categoryId,
    activeRun,
    horizonDays,
    dayIndex,
    chirpsData,
    stepCursor,
    era5Site,
    sectorPayload,
    ensemblePayload,
  ]);

  const setActiveTimelineIndex = (nextIdx: number) => {
    if (categoryId === 'stress-sim' || categoryId === 'infrastructure') {
      onChangeDayIndex(nextIdx);
    } else {
      setStepCursor(nextIdx);
    }
  };

  useEffect(() => {
    if (!playing || timelineMeta.length <= 1) return;
    const id = window.setInterval(() => {
      const next = (timelineMeta.index + 1) % timelineMeta.length;
      setActiveTimelineIndex(next);
    }, 850);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, timelineMeta.index, timelineMeta.length, categoryId]);

  // Dynamically resolve scientific output classification from active user parameters
  const outputClassification = useMemo(
    () =>
      resolveScenarioOutputClassification(categoryId, {
        precipScalePct,
        hydroMultiplier,
        era5TempOffset,
        solarDeratePct,
        agriDrySpellDays,
        fireBufferKm,
        slopeThresholdDeg,
      }),
    [
      categoryId,
      precipScalePct,
      hydroMultiplier,
      era5TempOffset,
      solarDeratePct,
      agriDrySpellDays,
      fireBufferKm,
      slopeThresholdDeg,
    ]
  );

  // Explicit scenario assumption summary shared across UI, CSV, and JSON exports
  const scenarioAssumptions = useMemo(() => {
    switch (categoryId) {
      case 'stress-sim':
        return `Scenario A: rain=${rainMm} mm/d, tempDelta=${tempDelta >= 0 ? '+' : ''}${tempDelta}°C, duration=${durationDays}d, horizon=${horizonDays}d`;
      case 'infrastructure':
        return `Scenario A: rain=${rainMm} mm/d, tempDelta=${tempDelta >= 0 ? '+' : ''}${tempDelta}°C, dur=${durationDays}d | Scenario B: rain=${rainMmB} mm/d, tempDelta=${tempDeltaB >= 0 ? '+' : ''}${tempDeltaB}°C, dur=${durationDays}d`;
      case 'precipitation':
        return `CHIRPS ${chirpsData?.datasetVersion ?? 'v2.0'} ${chirpsDays}d window; rainfall scaling=${precipScalePct >= 0 ? '+' : ''}${precipScalePct}%`;
      case 'hydrology':
        return `Catchment runoff multiplier=${hydroMultiplier.toFixed(1)}x applied to site flood index (B reference=2.2x)`;
      case 'climate-reanalysis':
        return `ERA5-Land anomaly vs baseline; diagnostic ΔT offset=${era5TempOffset >= 0 ? '+' : ''}${era5TempOffset}°C (B=+1.5°C above A)`;
      case 'wildfire':
        return `Active thermal anomaly proximity buffer=${fireBufferKm} km (baseline=25 km, B=${Math.min(150, Math.round(fireBufferKm * 1.5))} km)`;
      case 'terrain':
        return `GLO-90 DSM Horn slope vs screening threshold=${slopeThresholdDeg}° (delta = site slope − threshold)`;
      case 'solar-wind':
        return `Reanalysis GHI screening with thermal/cloud derating=${solarDeratePct >= 0 ? '+' : ''}${solarDeratePct}% (B=-4%)`;
      case 'agriculture':
        return `Drought baseline + dry-spell extension=+${agriDrySpellDays}d adjusted by CHIRPS rainfall (B=+12 stress pts)`;
      case 'cmip6-projections':
        return `CMIP6 model=${cmip6Model}, SSP A=${cmip6SspA.toUpperCase()}, SSP B=${cmip6SspB.toUpperCase()}, horizon=${cmip6Horizon} (°C Δ vs historical)`;
      case 'ensemble-forecast':
        return `40-member ensemble forecast percentile=${ensemblePercentile.toUpperCase()} vs P50 median baseline (B=P90)`;
      default:
        return category.honestyBanner;
    }
  }, [
    categoryId,
    category.honestyBanner,
    rainMm,
    tempDelta,
    durationDays,
    horizonDays,
    rainMmB,
    tempDeltaB,
    chirpsData?.datasetVersion,
    chirpsDays,
    precipScalePct,
    hydroMultiplier,
    era5TempOffset,
    fireBufferKm,
    slopeThresholdDeg,
    solarDeratePct,
    agriDrySpellDays,
    cmip6Model,
    cmip6SspA,
    cmip6SspB,
    cmip6Horizon,
    ensemblePercentile,
  ]);

  // Build normalized Impact Table rows, Chart series, and 2D Spatial Cells for the selected category
  const scenarioAnalytics = useMemo(() => {
    const filteredAssets =
      targetScope === 'asset' ? assets.filter((a) => a.id === targetAssetId) : assets;

    let rows: ScenarioAssetImpactRow[] = [];
    let chartSeries: Array<{ label: string; baseline: number; scenarioA: number; scenarioB?: number }> = [];
    let spatialCells: SpatialCellOverlay[] = [];
    let nativeBounds: [number, number, number, number] | null = null;
    let minVal = 0;
    let maxVal = 100;
    let unit = category.defaultUnit;
    let dataUnavailableMessage: string | null = null;

    if (categoryId === 'stress-sim' || categoryId === 'infrastructure') {
      const hasScores = filteredAssets.some((a) => overview?.latestScores?.[a.id]?.compositeRisk !== undefined);
      if (!hasScores && !activeRun?.results?.length) {
        dataUnavailableMessage = 'Live baseline risk scores are not loaded yet. Run /api/simulate or wait for overview sync.';
      } else {
        // Use persisted activeRun results for Scenario A ONLY when sliders match persisted run params
        const paramsMatchActiveRun = Boolean(
          activeRun &&
            activeRun.params.rainMmPerDay === rainMm &&
            activeRun.params.tempDeltaC === tempDelta &&
            activeRun.params.durationDays === durationDays &&
            activeRun.params.horizonDays === horizonDays
        );
        const dayPts = paramsMatchActiveRun
          ? (activeRun?.results ?? []).filter((pt) => pt.day === timelineMeta.index)
          : [];
        const dayMap = new Map(dayPts.map((pt) => [pt.assetId, pt]));

        rows = filteredAssets
          .filter((a) => overview?.latestScores?.[a.id]?.compositeRisk !== undefined || dayMap.has(a.id))
          .map((a) => {
            const baseScore = overview?.latestScores?.[a.id]?.compositeRisk ?? dayMap.get(a.id)?.compositeRisk;
            if (baseScore === undefined) return null;
            const pt = dayMap.get(a.id);
            const scenA = pt
              ? Number(pt.compositeRisk.toFixed(1))
              : computeStressPreviewScore(baseScore, a.floodSensitivity, a.heatSensitivity, rainMm, tempDelta, durationDays);
            const scenB = computeStressPreviewScore(
              baseScore,
              a.floodSensitivity,
              a.heatSensitivity,
              rainMmB,
              tempDeltaB,
              durationDays
            );
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(baseScore.toFixed(1)),
              scenarioValue: scenA,
              scenarioBValue: scenB,
              delta: Number((scenA - baseScore).toFixed(1)),
              unit: 'risk/100',
              status: classifyRiskStatus(scenA, 55, 75),
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);

        const lenDays = paramsMatchActiveRun && activeRun ? activeRun.params.horizonDays : horizonDays;
        const meanBase =
          rows.length > 0 ? Number((rows.reduce((s, r) => s + r.baselineValue, 0) / rows.length).toFixed(1)) : 0;
        const meanAPreview =
          rows.length > 0 ? Number((rows.reduce((s, r) => s + r.scenarioValue, 0) / rows.length).toFixed(1)) : 0;
        const meanB =
          rows.length > 0
            ? Number((rows.reduce((s, r) => s + (r.scenarioBValue ?? r.baselineValue), 0) / rows.length).toFixed(1))
            : 0;

        chartSeries = Array.from({ length: lenDays }, (_, d) => {
          if (paramsMatchActiveRun && activeRun) {
            const pts = activeRun.results.filter(
              (p) => p.day === d && (targetScope === 'portfolio' || p.assetId === targetAssetId)
            );
            const meanA =
              pts.length > 0
                ? Number((pts.reduce((s, p) => s + p.compositeRisk, 0) / pts.length).toFixed(1))
                : meanAPreview;
            return { label: `D${d + 1}`, baseline: meanBase, scenarioA: meanA, scenarioB: meanB };
          }
          // Live symmetric preview curve before persisting via Run / Rerun
          const ramp = d < durationDays ? (d + 1) / Math.max(1, durationDays) : Math.max(0.25, 1 - (d + 1 - durationDays) * 0.06);
          const previewA = Number((meanBase + (meanAPreview - meanBase) * ramp).toFixed(1));
          const previewB = Number((meanBase + (meanB - meanBase) * ramp).toFixed(1));
          return { label: `D${d + 1}`, baseline: meanBase, scenarioA: previewA, scenarioB: previewB };
        });
      }
      minVal = compareMode === 'ab' ? -40 : 0;
      maxVal = compareMode === 'ab' ? 40 : 100;
      unit = 'risk/100';
    } else if (categoryId === 'precipitation') {
      const exp = chirpsData?.assetExposure ?? [];
      if (!exp.length && !chirpsData?.dailySeries?.length) {
        dataUnavailableMessage = 'No live CHIRPS precipitation observations loaded yet. Click Run / Rerun to fetch.';
      } else {
        const expMap = new Map(exp.map((e) => [e.assetId, e]));
        const factor = 1 + precipScalePct / 100;
        rows = filteredAssets
          .map((a) => {
            const e = expMap.get(a.id);
            const base = e?.accumulationDailyMm ?? e?.latestDailyMm ?? null;
            if (base === null || base === undefined) return null;
            const scenA = Number((base * factor).toFixed(1));
            const scenB = Number((base * 1.4).toFixed(1));
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(base.toFixed(1)),
              scenarioValue: scenA,
              scenarioBValue: scenB,
              delta: Number((scenA - base).toFixed(1)),
              unit: 'mm',
              status: classifyRiskStatus(Math.abs(scenA - base) + (scenA > 120 ? 60 : 20), 60, 95),
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        chartSeries = (chirpsData?.dailySeries ?? [])
          .filter((pt) => pt.assetMm !== null || pt.botswanaMeanMm !== null)
          .map((pt) => {
            const mm = (pt.assetMm ?? pt.botswanaMeanMm) as number;
            return {
              label: pt.date.slice(5),
              baseline: Number(mm.toFixed(2)),
              scenarioA: Number((mm * factor).toFixed(2)),
              scenarioB: Number((mm * 1.4).toFixed(2)),
            };
          });
        spatialCells = (chirpsData?.regionalCells ?? []).map((c) => ({
          west: c.west,
          south: c.south,
          east: c.east,
          north: c.north,
          baselineValue: c.valueMm,
          value: Number((c.valueMm * factor).toFixed(2)),
        }));
        minVal = 0;
        maxVal = Math.max(25, ...spatialCells.map((c) => c.value), 50);
      }
      unit = 'mm';
    } else if (categoryId === 'hydrology') {
      const hasFloodScores = filteredAssets.some((a) => overview?.latestScores?.[a.id]?.floodIndex !== undefined);
      if (!hasFloodScores) {
        dataUnavailableMessage = 'Live site flood index scores are unavailable. Wait for overview sync or click Run / Rerun.';
      } else {
        rows = filteredAssets
          .map((a) => {
            const baseFlood = overview?.latestScores?.[a.id]?.floodIndex;
            if (baseFlood === undefined) return null;
            const scenA = Math.min(100, Number((baseFlood * hydroMultiplier * a.floodSensitivity).toFixed(1)));
            const scenB = Math.min(100, Number((baseFlood * 2.2 * a.floodSensitivity).toFixed(1)));
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(baseFlood.toFixed(1)),
              scenarioValue: scenA,
              scenarioBValue: scenB,
              delta: Number((scenA - baseFlood).toFixed(1)),
              unit: 'flood/100',
              status: classifyRiskStatus(scenA, 55, 78),
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);

        // Keep chartSeries strictly in flood/100 matching rows, KPIs, and legend
        const meanBaseFlood =
          rows.length > 0 ? Number((rows.reduce((s, r) => s + r.baselineValue, 0) / rows.length).toFixed(1)) : 0;
        const meanAFlood =
          rows.length > 0 ? Number((rows.reduce((s, r) => s + r.scenarioValue, 0) / rows.length).toFixed(1)) : 0;
        const meanBFlood =
          rows.length > 0
            ? Number((rows.reduce((s, r) => s + (r.scenarioBValue ?? r.baselineValue), 0) / rows.length).toFixed(1))
            : 0;
        chartSeries = Array.from({ length: 14 }, (_, i) => {
          const wave = 1 + 0.08 * Math.sin(i / 2);
          return {
            label: `D${i + 1}`,
            baseline: Number(Math.min(100, meanBaseFlood * wave).toFixed(1)),
            scenarioA: Number(Math.min(100, meanAFlood * wave).toFixed(1)),
            scenarioB: Number(Math.min(100, meanBFlood * wave).toFixed(1)),
          };
        });

        const rawCells = hydroStatus?.chirpsRamp?.regionalCells ?? [];
        const maxCellMm = Math.max(1, ...rawCells.map((c) => c.valueMm));
        spatialCells = rawCells.map((c) => {
          const baseIdx = Number(((c.valueMm / maxCellMm) * 50).toFixed(1));
          return {
            west: c.west,
            south: c.south,
            east: c.east,
            north: c.north,
            baselineValue: baseIdx,
            value: Math.min(100, Number((baseIdx * hydroMultiplier).toFixed(1))),
          };
        });
      }
      minVal = 0;
      maxVal = 100;
      unit = 'flood/100';
    } else if (categoryId === 'climate-reanalysis') {
      const siteMonths = era5Site?.months ?? [];
      const gridCells = era5Grid?.cells ?? [];
      if (!siteMonths.length && !gridCells.length) {
        dataUnavailableMessage = 'Live ERA5-Land reanalysis series not loaded yet. Click Run / Rerun to fetch.';
      } else {
        // Compute real baseline monthly anomaly relative to the mean across loaded site months when no explicit anomaly field exists
        const validTemps = siteMonths.map((m) => m.tempC).filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
        const siteMeanTemp =
          validTemps.length > 0 ? validTemps.reduce((s, v) => s + v, 0) / validTemps.length : null;
        const meanGridAnom = (() => {
          const vals = gridCells
            .map((c) => c.tempAnomalyC)
            .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
          return vals.length > 0 ? Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(2)) : 0;
        })();

        // Express rows, chartSeries, and spatialCells consistently in °C Δ
        rows = filteredAssets.map((a) => {
          const nearest = gridCells.reduce<{ dist: number; anom: number } | null>((best, c) => {
            if (c.tempAnomalyC === null || c.tempAnomalyC === undefined) return best;
            const d = haversineKm(a.lat, a.lon, c.lat, c.lon);
            if (!best || d < best.dist) return { dist: d, anom: c.tempAnomalyC };
            return best;
          }, null);
          const baseAnom = nearest ? Number(nearest.anom.toFixed(2)) : meanGridAnom;
          const scenA = Number((baseAnom + era5TempOffset).toFixed(2));
          const scenB = Number((baseAnom + era5TempOffset + 1.5).toFixed(2));
          return {
            assetId: a.id,
            assetName: a.name,
            sector: a.sector,
            baselineValue: baseAnom,
            scenarioValue: scenA,
            scenarioBValue: scenB,
            delta: Number((scenA - baseAnom).toFixed(2)),
            unit: '°C Δ',
            status: classifyRiskStatus(Math.abs(scenA) * 20, 45, 75),
          };
        });
        if (siteMeanTemp !== null) {
          chartSeries = siteMonths
            .filter((m) => typeof m.tempC === 'number' && Number.isFinite(m.tempC))
            .map((m) => {
              const anom = Number((m.tempC - siteMeanTemp).toFixed(2));
              return {
                label: m.month.slice(2),
                baseline: anom,
                scenarioA: Number((anom + era5TempOffset).toFixed(2)),
                scenarioB: Number((anom + era5TempOffset + 1.5).toFixed(2)),
              };
            });
        }
        spatialCells = gridCells
          .filter((c) => c.tempAnomalyC !== null && c.tempAnomalyC !== undefined)
          .map((c) => {
            const baseAnom = c.tempAnomalyC as number;
            return {
              west: c.lon - 0.25,
              south: c.lat - 0.25,
              east: c.lon + 0.25,
              north: c.lat + 0.25,
              baselineValue: baseAnom,
              value: Number((baseAnom + era5TempOffset).toFixed(2)),
            };
          });
      }
      minVal = -4;
      maxVal = 6;
      unit = '°C Δ';
    } else if (categoryId === 'wildfire') {
      const fires = overview?.fireHotspots ?? [];
      rows = filteredAssets.map((a) => {
        const nearCount = fires.filter((f) => haversineKm(a.lat, a.lon, f.lat, f.lon) <= fireBufferKm).length;
        const base25 = fires.filter((f) => haversineKm(a.lat, a.lon, f.lat, f.lon) <= 25).length;
        return {
          assetId: a.id,
          assetName: a.name,
          sector: a.sector,
          baselineValue: base25,
          scenarioValue: nearCount,
          scenarioBValue: fires.filter(
            (f) => haversineKm(a.lat, a.lon, f.lat, f.lon) <= Math.min(150, fireBufferKm * 1.5)
          ).length,
          delta: nearCount - base25,
          unit: 'fires',
          status: (nearCount >= 10
            ? 'critical'
            : nearCount >= 4
            ? 'high'
            : nearCount >= 1
            ? 'moderate'
            : 'low') as ScenarioAssetImpactRow['status'],
        };
      });
      // Consistent scope: use filteredAssets for BOTH baseline and scenarioA
      const base25Count = fires.filter((f) =>
        filteredAssets.some((a) => haversineKm(a.lat, a.lon, f.lat, f.lon) <= 25)
      ).length;
      chartSeries = [15, 30, 50, 75, 100, 125, 150].map((km) => ({
        label: `${km}km`,
        baseline: base25Count,
        scenarioA: fires.filter((f) => filteredAssets.some((a) => haversineKm(a.lat, a.lon, f.lat, f.lon) <= km)).length,
      }));
      minVal = 0;
      maxVal = Math.max(5, ...rows.map((r) => r.scenarioValue));
      unit = 'fires';
    } else if (categoryId === 'terrain') {
      if (!terrainData?.stats) {
        dataUnavailableMessage = 'Copernicus DEM GLO-90 terrain patch not loaded yet. Click Run / Rerun to retrieve.';
      } else {
        const meanSlope = terrainData.stats.meanSlopeDeg;
        const maxSlope = terrainData.stats.maxSlopeDeg;
        // Baseline = screening threshold so delta === scenarioValue - baselineValue (exceedance above threshold)
        rows = filteredAssets.map((a) => {
          const val = a.id === targetAssetId ? meanSlope : Number((meanSlope * a.floodSensitivity).toFixed(2));
          return {
            assetId: a.id,
            assetName: a.name,
            sector: a.sector,
            baselineValue: slopeThresholdDeg,
            scenarioValue: Number(val.toFixed(2)),
            delta: Number((val - slopeThresholdDeg).toFixed(2)),
            unit: 'deg',
            status: val >= slopeThresholdDeg * 1.6 ? 'critical' : val >= slopeThresholdDeg ? 'high' : 'low',
          };
        });
        chartSeries = (terrainData.westEastProfile ?? []).map((p) => ({
          label: `${(p.distanceM / 1000).toFixed(1)}km`,
          baseline: slopeThresholdDeg,
          scenarioA: p.slopeDeg,
        }));
        minVal = 0;
        maxVal = Math.max(8, maxSlope);
      }
      unit = 'deg';
    } else if (categoryId === 'solar-wind') {
      const sites = sectorPayload?.siteComparison ?? [];
      const era5Months = sectorPayload?.era5?.months ?? [];
      if (!sites.length && !era5Months.some((m) => m.solarKwhM2Day !== null)) {
        dataUnavailableMessage = 'Live solar irradiance reanalysis not loaded yet. Click Run / Rerun to retrieve.';
      } else {
        const siteMap = new Map(sites.map((s) => [s.assetId, s]));
        const factor = 1 + solarDeratePct / 100;
        rows = filteredAssets
          .map((a) => {
            const s = siteMap.get(a.id);
            const baseSolar = s?.meanSolarKwhM2Day ?? null;
            if (baseSolar === null || baseSolar === undefined) return null;
            const scenA = Number((baseSolar * factor).toFixed(2));
            const scenB = Number((baseSolar * 0.96).toFixed(2));
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(baseSolar.toFixed(2)),
              scenarioValue: scenA,
              scenarioBValue: scenB,
              delta: Number((scenA - baseSolar).toFixed(2)),
              unit: 'kWh/m²/d',
              status: (scenA < 5.2 ? 'high' : 'low') as ScenarioAssetImpactRow['status'],
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        chartSeries = era5Months
          .filter((m) => m.solarKwhM2Day !== null && m.solarKwhM2Day !== undefined)
          .map((m) => {
            const sVal = m.solarKwhM2Day as number;
            return {
              label: m.month.slice(2),
              baseline: Number(sVal.toFixed(2)),
              scenarioA: Number((sVal * factor).toFixed(2)),
              scenarioB: Number((sVal * 0.96).toFixed(2)),
            };
          });
      }
      minVal = 3;
      maxVal = 8;
      unit = 'kWh/m²/d';
    } else if (categoryId === 'agriculture') {
      const hasDroughtScores = filteredAssets.some((a) => overview?.latestScores?.[a.id]?.droughtIndex !== undefined);
      const era5Months = sectorPayload?.era5?.months ?? [];
      if (!hasDroughtScores && !era5Months.some((m) => m.soilMoistureM3m3 !== null)) {
        dataUnavailableMessage = 'Live soil moisture or drought baseline data is unavailable. Click Run / Rerun to fetch.';
      } else {
        const expMap = new Map((chirpsData?.assetExposure ?? []).map((e) => [e.assetId, e]));
        rows = filteredAssets
          .map((a) => {
            const baseRisk = overview?.latestScores?.[a.id]?.droughtIndex;
            if (baseRisk === undefined) return null;
            const expRow = expMap.get(a.id);
            const observedRain = expRow?.accumulationDailyMm ?? expRow?.latestDailyMm ?? 0;
            const stressPenalty = Math.min(95, Number((agriDrySpellDays * 2.1 * a.droughtSensitivity).toFixed(1)));
            const scenA = Math.min(
              100,
              Math.max(0, Number((baseRisk + stressPenalty * 0.35 - Math.min(15, observedRain * 0.15)).toFixed(1)))
            );
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(baseRisk.toFixed(1)),
              scenarioValue: scenA,
              scenarioBValue: Math.min(100, Number((scenA + 12).toFixed(1))),
              delta: Number((scenA - baseRisk).toFixed(1)),
              unit: 'stress/100',
              status: classifyRiskStatus(scenA, 55, 78),
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        // Express soil-moisture proxy strictly in stress/100 (1 - theta) * 100 matching rows & KPIs
        chartSeries = era5Months
          .filter((m) => m.soilMoistureM3m3 !== null && m.soilMoistureM3m3 !== undefined)
          .map((m) => {
            const baseStress = Math.min(100, Math.max(0, Number(((1 - (m.soilMoistureM3m3 as number) * 2) * 100).toFixed(1))));
            const scenStress = Math.min(100, Number((baseStress + agriDrySpellDays * 0.65).toFixed(1)));
            return {
              label: m.month.slice(2),
              baseline: baseStress,
              scenarioA: scenStress,
              scenarioB: Math.min(100, Number((scenStress + 12).toFixed(1))),
            };
          });
      }
      minVal = 0;
      maxVal = 100;
      unit = 'stress/100';
    } else if (categoryId === 'cmip6-projections') {
      const cmip = sectorPayload?.cmip6;
      if (!cmip) {
        dataUnavailableMessage = 'CMIP6 multi-model projection data not loaded yet. Click Run / Rerun to retrieve.';
      } else {
        const periodIdx = cmip6Horizon === 'near' ? 0 : cmip6Horizon === 'mid' ? 1 : 2;
        const scA = cmip.scenarioComparison?.find((s) => s.ssp === cmip6SspA);
        const scB = cmip.scenarioComparison?.find((s) => s.ssp === cmip6SspB);
        const dTa =
          periodIdx === 2
            ? scA?.lateCenturyTempDeltaC ?? cmip.futurePeriods?.[2]?.tempDeltaVsHistC ?? null
            : scA?.midCenturyTempDeltaC ?? cmip.futurePeriods?.[periodIdx]?.tempDeltaVsHistC ?? null;
        const dTb =
          periodIdx === 2
            ? scB?.lateCenturyTempDeltaC ?? null
            : scB?.midCenturyTempDeltaC ?? null;

        if (dTa === null || dTa === undefined) {
          dataUnavailableMessage = 'Selected CMIP6 scenario horizon returned no temperature anomaly values.';
        } else {
          rows = filteredAssets.map((a) => {
            const valA = Number((dTa * (0.92 + 0.08 * a.heatSensitivity)).toFixed(2));
            const valB = dTb !== null && dTb !== undefined ? Number((dTb * (0.92 + 0.08 * a.heatSensitivity)).toFixed(2)) : valA;
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: 0,
              scenarioValue: valA,
              scenarioBValue: valB,
              delta: valA,
              unit: '°C Δ',
              status: (valA >= 3.0 ? 'critical' : valA >= 2.0 ? 'high' : 'moderate') as ScenarioAssetImpactRow['status'],
            };
          });
          // Plot chartSeries strictly in °C Δ relative to historical baseline (matches rows & unit)
          const histBase = cmip.historicalPeriod?.meanTasC;
          if (histBase !== null && histBase !== undefined) {
            const series = cmip.annualSeries ?? [];
            chartSeries = series
              .filter((pt, idx) => pt.tasC !== null && (idx % 3 === 0 || idx === series.length - 1))
              .map((pt) => {
                const deltaA = Number(((pt.tasC as number) - histBase).toFixed(2));
                const shift = dTb !== null && dTb !== undefined ? dTb - dTa : 0;
                return {
                  label: String(pt.year),
                  baseline: 0,
                  scenarioA: deltaA,
                  scenarioB: pt.periodType === 'projection' ? Number((deltaA + shift).toFixed(2)) : deltaA,
                };
              });
          }
          nativeBounds = cmip.nativeGridCellBounds ?? null;
        }
      }
      minVal = -1;
      maxVal = 5;
      unit = '°C Δ';
    } else if (categoryId === 'ensemble-forecast') {
      if (!ensemblePayload.length) {
        dataUnavailableMessage = 'No live 40-member ensemble forecast data loaded yet. Click Run / Rerun to fetch.';
      } else {
        const empMap = new Map(ensemblePayload.map((e) => [e.assetId, e]));
        rows = filteredAssets
          .map((a) => {
            const emp = empMap.get(a.id);
            const day = emp?.days?.[Math.min(timelineMeta.index, Math.max(0, (emp?.days?.length ?? 1) - 1))];
            if (!day) return null;
            const p50 = day.p50Mm;
            const val = ensemblePercentile === 'p10' ? day.p10Mm : ensemblePercentile === 'p90' ? day.p90Mm : p50;
            return {
              assetId: a.id,
              assetName: a.name,
              sector: a.sector,
              baselineValue: Number(p50.toFixed(1)),
              scenarioValue: Number(val.toFixed(1)),
              scenarioBValue: Number(day.p90Mm.toFixed(1)),
              delta: Number((val - p50).toFixed(1)),
              unit: 'mm/d',
              status: (val >= 35 ? 'critical' : val >= 15 ? 'high' : 'low') as ScenarioAssetImpactRow['status'],
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);
        // Baseline matches rows: P50 median forecast
        const lead = ensemblePayload[0]?.days ?? [];
        chartSeries = lead.map((d) => ({
          label: d.date.slice(5),
          baseline: Number(d.p50Mm.toFixed(2)),
          scenarioA: Number(
            (ensemblePercentile === 'p90' ? d.p90Mm : ensemblePercentile === 'p10' ? d.p10Mm : d.p50Mm).toFixed(2)
          ),
          scenarioB: Number(d.p90Mm.toFixed(2)),
        }));
        minVal = 0;
        maxVal = Math.max(25, ...rows.map((r) => r.scenarioValue));
      }
      unit = 'mm/d';
    }

    const withAb = computeScenarioAbDelta(rows);
    const meanA =
      rows.length > 0 ? Number((rows.reduce((s, r) => s + r.scenarioValue, 0) / rows.length).toFixed(1)) : 0;
    const peakRow = rows.slice().sort((a, b) => b.scenarioValue - a.scenarioValue)[0] ?? null;
    const highCount = rows.filter((r) => r.status === 'high' || r.status === 'critical').length;

    return {
      rows: withAb,
      chartSeries,
      spatialCells,
      nativeBounds,
      minVal,
      maxVal,
      unit,
      dataUnavailableMessage,
      kpis: {
        meanA: rows.length > 0 ? meanA : null,
        peakAsset: peakRow ? `${peakRow.assetId} (${peakRow.scenarioValue} ${unit})` : 'n/a',
        highCount,
        stepLabel: timelineMeta.label,
      },
    };
  }, [
    categoryId,
    category.defaultUnit,
    targetScope,
    targetAssetId,
    assets,
    activeRun,
    timelineMeta,
    overview,
    rainMm,
    tempDelta,
    durationDays,
    rainMmB,
    tempDeltaB,
    horizonDays,
    compareMode,
    chirpsData,
    precipScalePct,
    hydroStatus,
    hydroMultiplier,
    era5Site,
    era5Grid,
    era5TempOffset,
    fireBufferKm,
    terrainData,
    slopeThresholdDeg,
    sectorPayload,
    solarDeratePct,
    agriDrySpellDays,
    cmip6Horizon,
    cmip6SspA,
    cmip6SspB,
    ensemblePayload,
    ensemblePercentile,
  ]);

  const handleExportCsv = () => {
    const csv = buildScenarioCsv(category, scenarioAnalytics.rows, compareMode === 'ab', {
      outputClassification,
      assumptions: scenarioAssumptions,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gcdtp-${category.id}-${targetScope === 'asset' ? targetAssetId : 'botswana'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'GCDTP — GeoClimate Digital Twin Platform (Simulation Lab)',
      category: category.id,
      inputClassification: category.inputClassification,
      outputClassification,
      analyticalMethod: category.analyticalMethod,
      isDiagnosticScreening: category.isDiagnosticScreening,
      spatialResolution: category.spatialResolution,
      temporalCoverage: category.temporalCoverage,
      scenarioAssumptions,
      limitations: category.limitations,
      honestyBanner: category.honestyBanner,
      unit: scenarioAnalytics.unit,
      ...(categoryId === 'precipitation' || categoryId === 'agriculture'
        ? {
            chirpsVersion: chirpsData?.datasetVersion ?? 'v2.0',
            chirpsNativeResolution: chirpsData?.nativeResolution ?? null,
            chirpsAnalysisResolution: chirpsData?.analysisResolution ?? null,
          }
        : {}),
      scope: targetScope,
      targetAssetId: targetScope === 'asset' ? targetAssetId : null,
      timestep: timelineMeta.label,
      compareMode,
      kpis: scenarioAnalytics.kpis,
      impactRows: scenarioAnalytics.rows,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gcdtp-${category.id}-${targetScope === 'asset' ? targetAssetId : 'botswana'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleViewScenarioOnGlobe = () => {
    if (categoryId === 'precipitation' || categoryId === 'agriculture') {
      onActivateGlobeLayer?.({ layers: ['chirps-rainfall'], flyTo: targetScope === 'asset' ? targetAssetId : 'botswana' });
    } else if (categoryId === 'hydrology') {
      onActivateGlobeLayer?.({ layers: ['wofs-observed-water', 'hydro-extent'], flyTo: 'gaborone-dam' });
    } else if (categoryId === 'wildfire') {
      onActivateGlobeLayer?.({ layers: ['active-fires'], flyTo: 'botswana' });
    } else if (categoryId === 'terrain') {
      onActivateGlobeLayer?.({ layers: ['terrain-3d'], flyTo: targetAssetId });
    } else if (categoryId === 'climate-reanalysis') {
      onActivateGlobeLayer?.({ layers: [], destineMetric: 'tempAnomaly', flyTo: 'botswana' });
    } else {
      onFocusAssetOnGlobe(targetAssetId);
    }
  };

  const classMeta = CLASSIFICATION_META[outputClassification];
  const inputMeta = CLASSIFICATION_META[category.inputClassification];

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 p-4 md:p-5 text-slate-100">
      <div className={docked ? 'space-y-3.5' : 'max-w-7xl mx-auto space-y-5'}>
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <Sliders className="w-5 h-5 text-[#D9A441] shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base md:text-lg font-display font-bold text-white">
                  Simulation Lab
                </h1>
                <span
                  data-testid="sim-output-classification"
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono ${classMeta.toneClass}`}
                >
                  {classMeta.badge}
                </span>
                <SectionInfoButton guideId="simulation-lab" align="left" />
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Interactive geospatial scenario environment across 11 operational climate, hydro, terrain, and asset categories.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowEmbeddedSector((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                showEmbeddedSector
                  ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                  : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{showEmbeddedSector ? 'Back to Scenario Lab' : 'Sector Deep-Dive'}</span>
            </button>
          </div>
        </div>

        {/* 11-Category Selector Grid */}
        {!showEmbeddedSector && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
            {SCENARIO_CATEGORIES.map((cat) => {
              const active = cat.id === categoryId;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategoryId(cat.id);
                    setStepCursor(0);
                  }}
                  className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition cursor-pointer ${
                    active
                      ? 'bg-[#1B7F79]/25 border-[#1B7F79] text-white font-semibold'
                      : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <div className="truncate">{cat.shortLabel}</div>
                  <div className="text-[10px] font-mono text-slate-400 truncate">
                    {CLASSIFICATION_META[cat.classification].shortLabel}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {showEmbeddedSector ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(['water', 'mining', 'energy', 'agriculture'] as SectorId[]).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => {
                    setWorkspaceMode(sec);
                    onModeChange?.(sec);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs border cursor-pointer capitalize ${
                    workspaceMode === sec
                      ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  {sec === 'water' ? 'Climate Intelligence' : sec}
                </button>
              ))}
            </div>
            <SectorIntelligenceWorkspace
              sector={workspaceMode === 'stress' ? 'water' : workspaceMode}
              assets={assets}
              selectedAssetId={targetAssetId}
              onAssetChange={(id) => {
                setTargetAssetId(id);
                onAssetChange?.(id);
              }}
              onFocusAssetOnGlobe={onFocusAssetOnGlobe}
              onActivateGlobeLayer={onActivateGlobeLayer}
              onHighlightNativeGridCell={onHighlightNativeGridCell ?? (() => {})}
              onApplyStressPreset={async (preset) => {
                setShowEmbeddedSector(false);
                setCategoryId('stress-sim');
                await runCategoryScenario({
                  stressOverride: {
                    name: preset.name,
                    rainMm: preset.rainMmPerDay,
                    tempDelta: preset.tempDeltaC,
                    durationDays: preset.durationDays,
                    horizonDays: preset.horizonDays,
                  },
                });
              }}
            />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Honesty / Classification & Provenance Metadata Banner */}
            <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-[11px] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-white">{category.label}</div>
                  <div className="text-slate-300">{category.honestyBanner}</div>
                </div>
                {statusNotice && (
                  <span className="font-mono text-[10px] text-teal-300">{statusNotice}</span>
                )}
              </div>
              {propagatedAssetContext?.targetAssetId && targetScope === 'asset' && (
                <div className="p-2.5 rounded-lg bg-slate-950/75 border border-teal-500/30 space-y-1 text-[10px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-teal-200">
                      Propagated Asset Context: {propagatedAssetContext.targetAssetId}
                      {propagatedAssetContext.sector ? ` · ${propagatedAssetContext.sector}` : ''}
                    </span>
                    {typeof propagatedAssetContext.lat === 'number' &&
                      typeof propagatedAssetContext.lon === 'number' && (
                        <span className="font-mono text-slate-400">
                          {propagatedAssetContext.lat.toFixed(4)}°, {propagatedAssetContext.lon.toFixed(4)}°
                        </span>
                      )}
                  </div>
                  {propagatedAssetContext.baseline && (
                    <div className="font-mono text-slate-300">
                      Baseline ({propagatedAssetContext.baseline.date ?? 'n/a'}): Composite{' '}
                      {propagatedAssetContext.baseline.compositeRisk ?? 'n/a'}/100 · Water store{' '}
                      {propagatedAssetContext.baseline.waterStoreMm ?? 'n/a'} mm · Flood{' '}
                      {propagatedAssetContext.baseline.floodIndex ?? 'n/a'} · Drought{' '}
                      {propagatedAssetContext.baseline.droughtIndex ?? 'n/a'} · Heat{' '}
                      {propagatedAssetContext.baseline.heatIndex ?? 'n/a'}
                    </div>
                  )}
                  {propagatedAssetContext.compatibleVariables &&
                    propagatedAssetContext.compatibleVariables.length > 0 && (
                      <div className="text-slate-400">
                        Compatible variables:{' '}
                        <span className="font-mono text-slate-200">
                          {propagatedAssetContext.compatibleVariables.join(', ')}
                        </span>
                      </div>
                    )}
                  {propagatedAssetContext.methodology && (
                    <div className="text-slate-400">{propagatedAssetContext.methodology}</div>
                  )}
                  {propagatedAssetContext.limitations &&
                    propagatedAssetContext.limitations.length > 0 && (
                      <div className="text-amber-300/90">
                        Limitation: {propagatedAssetContext.limitations[0]}
                      </div>
                    )}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-1 pt-2 border-t border-slate-800/80 text-[10px] text-slate-400">
                <div>
                  <span className="text-slate-300 font-medium">Input:</span>{' '}
                  <span className="font-mono text-slate-200">{inputMeta.shortLabel}</span>
                  {' · '}
                  <span className="text-slate-300 font-medium">Output:</span>{' '}
                  <span className="font-mono text-amber-200">{classMeta.shortLabel}</span>
                </div>
                <div className="truncate" title={category.analyticalMethod}>
                  <span className="text-slate-300 font-medium">Method:</span> {category.analyticalMethod}
                </div>
                <div className="truncate" title={category.spatialResolution}>
                  <span className="text-slate-300 font-medium">Resolution:</span> {category.spatialResolution}
                </div>
                <div className="truncate" title={category.temporalCoverage}>
                  <span className="text-slate-300 font-medium">Coverage:</span> {category.temporalCoverage}
                </div>
              </div>
              <div className="text-[10px] text-slate-400">
                <span className="text-slate-300 font-medium">Role:</span>{' '}
                {category.isDiagnosticScreening ? 'Diagnostic screening' : 'Direct analytical / forecast / projection'}
                {' · '}
                <span className="text-slate-300 font-medium">Limitations:</span> {category.limitations}
              </div>
            </div>

            {/* Interactive Controls Card */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3.5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label htmlFor="sim-scope-select" className="text-slate-300 block text-[11px]">
                    Geographic Scope
                  </label>
                  <select
                    id="sim-scope-select"
                    value={targetScope}
                    onChange={(e) => setTargetScope(e.target.value as 'portfolio' | 'asset')}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
                  >
                    <option value="portfolio">Whole Botswana &amp; SADC Portfolio (16 assets)</option>
                    <option value="asset">Single Infrastructure Asset</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="sim-asset-select" className="text-slate-300 block text-[11px]">
                    Target / Focus Asset
                  </label>
                  <select
                    id="sim-asset-select"
                    value={targetAssetId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setTargetAssetId(nextId);
                      onAssetChange?.(nextId);
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.id} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="sim-dataset-select" className="text-slate-300 block text-[11px]">
                    Active Dataset Source
                  </label>
                  <select
                    id="sim-dataset-select"
                    value={datasetId}
                    onChange={(e) => setDatasetId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 cursor-pointer"
                  >
                    {category.datasetOptions.map((ds) => (
                      <option key={ds.id} value={ds.id}>
                        {ds.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Category-specific Interactive Sliders & Selectors */}
              {(categoryId === 'stress-sim' || categoryId === 'infrastructure') && (
                <div className="space-y-2.5 pt-1 border-t border-slate-800/80">
                  <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setRainMm(p.rainMm);
                          setTempDelta(p.tempDelta);
                          setDurationDays(p.durationDays);
                          setHorizonDays(p.horizonDays);
                        }}
                        className="px-2 py-1 rounded bg-slate-900 border border-slate-700 hover:border-[#D9A441] text-[11px] text-slate-200 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums text-[11px]">
                    <label className="space-y-1 block">
                      <span className="font-sans text-slate-300 flex justify-between">
                        <span>Rain A</span>
                        <span className="text-sky-300">{rainMm} mm/d</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={120}
                        value={rainMm}
                        onChange={(e) => setRainMm(Number(e.target.value))}
                        className="w-full accent-[#1B7F79] cursor-pointer"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="font-sans text-slate-300 flex justify-between">
                        <span>Temp Δ A</span>
                        <span className="text-amber-300">{tempDelta >= 0 ? `+${tempDelta}` : tempDelta}°C</span>
                      </span>
                      <input
                        type="range"
                        min={-3}
                        max={10}
                        step={0.5}
                        value={tempDelta}
                        onChange={(e) => setTempDelta(Number(e.target.value))}
                        className="w-full accent-[#D9A441] cursor-pointer"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="font-sans text-slate-300 flex justify-between">
                        <span>Duration</span>
                        <span>{durationDays} d</span>
                      </span>
                      <input
                        type="range"
                        min={1}
                        max={30}
                        value={durationDays}
                        onChange={(e) => setDurationDays(Number(e.target.value))}
                        className="w-full accent-[#1B7F79] cursor-pointer"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="font-sans text-slate-300 flex justify-between">
                        <span>Horizon</span>
                        <span>{horizonDays} d</span>
                      </span>
                      <input
                        type="range"
                        min={7}
                        max={30}
                        value={horizonDays}
                        onChange={(e) => setHorizonDays(Number(e.target.value))}
                        className="w-full accent-sky-400 cursor-pointer"
                      />
                    </label>
                  </div>
                  {compareMode === 'ab' && (
                    <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/70 font-mono tabular-nums text-[11px]">
                      <label className="space-y-1 block">
                        <span className="font-sans text-purple-200 flex justify-between">
                          <span>Scenario B Rain</span>
                          <span>{rainMmB} mm/d</span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={120}
                          value={rainMmB}
                          onChange={(e) => setRainMmB(Number(e.target.value))}
                          className="w-full accent-purple-400 cursor-pointer"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="font-sans text-purple-200 flex justify-between">
                          <span>Scenario B Temp Δ</span>
                          <span>{tempDeltaB >= 0 ? `+${tempDeltaB}` : tempDeltaB}°C</span>
                        </span>
                        <input
                          type="range"
                          min={-3}
                          max={10}
                          step={0.5}
                          value={tempDeltaB}
                          onChange={(e) => setTempDeltaB(Number(e.target.value))}
                          className="w-full accent-purple-400 cursor-pointer"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {categoryId === 'precipitation' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80 text-[11px]">
                  <div className="space-y-1">
                    <span className="text-slate-300 block">CHIRPS Observation Window</span>
                    <div className="flex gap-1.5">
                      {([14, 21, 30] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setChirpsDays(d)}
                          className={`px-2.5 py-1 rounded border font-mono cursor-pointer ${
                            chirpsDays === d
                              ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          {d}d
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="space-y-1 block font-mono tabular-nums">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Hypothetical Rainfall Scaling</span>
                      <span className="text-cyan-300">{precipScalePct >= 0 ? `+${precipScalePct}%` : `${precipScalePct}%`}</span>
                    </span>
                    <input
                      type="range"
                      min={-60}
                      max={150}
                      step={5}
                      value={precipScalePct}
                      onChange={(e) => setPrecipScalePct(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'hydrology' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Catchment Runoff Multiplier</span>
                      <span className="text-teal-300">{hydroMultiplier.toFixed(1)}×</span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={3.0}
                      step={0.1}
                      value={hydroMultiplier}
                      onChange={(e) => setHydroMultiplier(Number(e.target.value))}
                      className="w-full accent-teal-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'climate-reanalysis' && (
                <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Diagnostic Temperature Sensitivity Offset</span>
                      <span className="text-amber-300">{era5TempOffset >= 0 ? `+${era5TempOffset}` : era5TempOffset}°C</span>
                    </span>
                    <input
                      type="range"
                      min={-2}
                      max={5}
                      step={0.5}
                      value={era5TempOffset}
                      onChange={(e) => setEra5TempOffset(Number(e.target.value))}
                      className="w-full accent-amber-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'wildfire' && (
                <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Asset Thermal Proximity Buffer</span>
                      <span className="text-orange-300">{fireBufferKm} km</span>
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={150}
                      step={5}
                      value={fireBufferKm}
                      onChange={(e) => setFireBufferKm(Number(e.target.value))}
                      className="w-full accent-orange-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'terrain' && (
                <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Slope Screening Threshold</span>
                      <span className="text-emerald-300">{slopeThresholdDeg}°</span>
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={18}
                      step={0.5}
                      value={slopeThresholdDeg}
                      onChange={(e) => setSlopeThresholdDeg(Number(e.target.value))}
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'solar-wind' && (
                <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Thermal / Cloud Derating Factor</span>
                      <span className="text-amber-300">{solarDeratePct >= 0 ? `+${solarDeratePct}%` : `${solarDeratePct}%`}</span>
                    </span>
                    <input
                      type="range"
                      min={-25}
                      max={15}
                      step={1}
                      value={solarDeratePct}
                      onChange={(e) => setSolarDeratePct(Number(e.target.value))}
                      className="w-full accent-amber-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'agriculture' && (
                <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <label className="space-y-1 block">
                    <span className="font-sans text-slate-300 flex justify-between">
                      <span>Dry-Spell Stress Extension</span>
                      <span className="text-lime-300">+{agriDrySpellDays} days</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={30}
                      step={1}
                      value={agriDrySpellDays}
                      onChange={(e) => setAgriDrySpellDays(Number(e.target.value))}
                      className="w-full accent-lime-400 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {categoryId === 'cmip6-projections' && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                  <div className="space-y-1">
                    <span className="text-slate-300 block">CMIP6 GCM</span>
                    <select
                      value={cmip6Model}
                      onChange={(e) => setCmip6Model(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 cursor-pointer"
                    >
                      {CMIP6_MODELS.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-300 block">Scenario A SSP</span>
                    <select
                      value={cmip6SspA}
                      onChange={(e) => setCmip6SspA(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 cursor-pointer"
                    >
                      {SSP_OPTIONS.map((s) => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-300 block">Scenario B SSP</span>
                    <select
                      value={cmip6SspB}
                      onChange={(e) => setCmip6SspB(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 cursor-pointer"
                    >
                      {SSP_OPTIONS.map((s) => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-300 block">Horizon</span>
                    <select
                      value={cmip6Horizon}
                      onChange={(e) => setCmip6Horizon(e.target.value as 'near' | 'mid' | 'late')}
                      className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 cursor-pointer"
                    >
                      <option value="near">Near (2021–2040)</option>
                      <option value="mid">Mid-Century (2041–2060)</option>
                      <option value="late">End-Century (2081–2100)</option>
                    </select>
                  </div>
                </div>
              )}

              {categoryId === 'ensemble-forecast' && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                  <span className="text-slate-300">Ensemble Percentile:</span>
                  {(['p10', 'p50', 'p90'] as const).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setEnsemblePercentile(pct)}
                      className={`px-2.5 py-1 rounded border font-mono uppercase cursor-pointer ${
                        ensemblePercentile === pct
                          ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      {pct}
                    </button>
                  ))}
                </div>
              )}

              {/* Action Toolbar: Run / Cancel / Comparison / Playback / Exports */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runCategoryScenario({ forceRefresh: false })}
                    disabled={running}
                    className="px-3 py-1.5 rounded-lg bg-[#D9A441] hover:brightness-105 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>{running ? 'Running...' : 'Run / Rerun'}</span>
                  </button>
                  {running && (
                    <button
                      type="button"
                      onClick={cancelRunning}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-950/80 border border-rose-500/60 text-rose-100 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Square className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleViewScenarioOnGlobe}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-400 text-cyan-200 text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Sync Globe</span>
                  </button>
                  {onOpenSectorIntelligence && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenSectorIntelligence(
                          categoryId === 'solar-wind'
                            ? 'energy'
                            : categoryId === 'agriculture'
                            ? 'agriculture'
                            : categoryId === 'terrain'
                            ? 'mining'
                            : 'water'
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-teal-200 text-xs cursor-pointer"
                    >
                      Sector Deep-Dive
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'none', label: 'Single' },
                        ...(category.supportsBeforeAfter ? [{ id: 'before-after', label: 'Before/After' }] : []),
                        ...(category.supportsAbComparison ? [{ id: 'ab', label: 'A vs B' }] : []),
                      ] as Array<{ id: 'none' | 'before-after' | 'ab'; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCompareMode(m.id)}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          compareMode === m.id ? 'bg-[#1B7F79] text-white' : 'text-slate-300'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-teal-400 text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-amber-400 text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>JSON</span>
                  </button>
                </div>
              </div>

              {/* Timeline Scrubber + Play / Pause / Reset */}
              {timelineMeta.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-100 flex items-center gap-1 cursor-pointer"
                  >
                    {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{playing ? 'Pause' : 'Play'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setActiveTimelineIndex(0);
                    }}
                    className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                  <input
                    type="range"
                    aria-label="Scenario timestep scrubber"
                    min={0}
                    max={Math.max(0, timelineMeta.length - 1)}
                    value={timelineMeta.index}
                    onChange={(e) => {
                      setPlaying(false);
                      setActiveTimelineIndex(Number(e.target.value));
                    }}
                    className="flex-1 accent-[#D9A441] cursor-pointer"
                  />
                  <span className="font-mono text-amber-300 tabular-nums shrink-0">
                    {timelineMeta.label}
                  </span>
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            {scenarioAnalytics.dataUnavailableMessage && (
              <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{scenarioAnalytics.dataUnavailableMessage}</span>
              </div>
            )}

            {/* 4 Live Scenario KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums text-xs">
              <div className="p-2.5 rounded-xl bg-[#040e1a] border border-slate-800">
                <span className="font-sans text-[11px] text-slate-400 block">Portfolio Mean</span>
                <span className="text-sm font-semibold text-teal-300 mt-0.5 block">
                  {scenarioAnalytics.kpis.meanA !== null
                    ? `${scenarioAnalytics.kpis.meanA} ${scenarioAnalytics.unit}`
                    : '—'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-[#040e1a] border border-slate-800">
                <span className="font-sans text-[11px] text-slate-400 block">Peak Impact</span>
                <span className="text-xs font-semibold text-amber-300 mt-0.5 block truncate">
                  {scenarioAnalytics.kpis.peakAsset}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-[#040e1a] border border-slate-800">
                <span className="font-sans text-[11px] text-slate-400 block">Elevated Assets</span>
                <span className="text-sm font-semibold text-rose-300 mt-0.5 block">
                  {scenarioAnalytics.kpis.highCount} / {scenarioAnalytics.rows.length}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-[#040e1a] border border-slate-800">
                <span className="font-sans text-[11px] text-slate-400 block">Active Step</span>
                <span className="text-xs font-semibold text-slate-100 mt-0.5 block">
                  {scenarioAnalytics.kpis.stepLabel}
                </span>
              </div>
            </div>

            {/* Interactive 2D Geospatial Scenario Map */}
            <SimulationScenarioMap
              category={category}
              assets={assets}
              selectedAssetId={targetAssetId}
              onSelectAsset={(id) => {
                setTargetAssetId(id);
                onAssetChange?.(id);
                onFocusAssetOnGlobe(id);
              }}
              impactRows={scenarioAnalytics.rows}
              spatialCells={scenarioAnalytics.spatialCells}
              nativeGridBounds={scenarioAnalytics.nativeBounds}
              fireHotspots={overview?.fireHotspots ?? []}
              fireBufferKm={fireBufferKm}
              hillshadeGrid={terrainData?.hillshadeGrid ?? null}
              flowAccumGrid={terrainData?.flowAccumGrid ?? null}
              rampId={rampId}
              onChangeRamp={setRampId}
              compareMode={compareMode}
              beforeAfterSplitPct={beforeAfterSplitPct}
              onChangeBeforeAfterSplitPct={setBeforeAfterSplitPct}
              minVal={scenarioAnalytics.minVal}
              maxVal={scenarioAnalytics.maxVal}
              unit={scenarioAnalytics.unit}
            />

            {/* Live Trajectory Chart */}
            {scenarioAnalytics.chartSeries.length > 0 && (
              <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-white">
                    Scenario Trajectory ({scenarioAnalytics.unit})
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    Solid: Baseline · Dashed: Scenario A{compareMode === 'ab' ? ' / Scenario B' : ''}
                  </span>
                </div>
                <div className="w-full h-44 select-none">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={scenarioAnalytics.chartSeries} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="label" stroke="#94a3b8" fontSize={10} />
                      <YAxis stroke="#38bdf8" fontSize={10} domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          background: '#080d19',
                          border: '1px solid rgba(56,189,248,0.35)',
                          borderRadius: '8px',
                          fontSize: '11px',
                          color: '#f1f5f9',
                        }}
                      />
                      <Line type="monotone" dataKey="baseline" name="Baseline" stroke="#94a3b8" strokeWidth={1.6} dot={false} />
                      <Line type="monotone" dataKey="scenarioA" name="Scenario A" stroke="#f59e0b" strokeDasharray="4 3" strokeWidth={2.2} dot={{ r: 2 }} />
                      {compareMode === 'ab' && (
                        <Line type="monotone" dataKey="scenarioB" name="Scenario B" stroke="#c084fc" strokeDasharray="2 2" strokeWidth={2} dot={false} />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Affected Assets Impact Table */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-display font-semibold text-white">
                  Asset Impact &amp; Sensitivity Table ({scenarioAnalytics.rows.length})
                </span>
                <span className="text-[11px] text-slate-400">Click row to focus globe</span>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-300 sticky top-0">
                    <tr>
                      <th className="py-2 px-3 font-medium">Asset</th>
                      <th className="py-2 px-2.5 font-medium text-right">Baseline</th>
                      <th className="py-2 px-2.5 font-medium text-right">Scenario A</th>
                      {compareMode === 'ab' && (
                        <th className="py-2 px-2.5 font-medium text-right">Scenario B</th>
                      )}
                      <th className="py-2 px-2.5 font-medium text-right">
                        {compareMode === 'ab' ? 'B − A' : 'Δ'}
                      </th>
                      <th className="py-2 px-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                    {scenarioAnalytics.rows.map((r) => (
                      <tr
                        key={r.assetId}
                        onClick={() => {
                          setTargetAssetId(r.assetId);
                          onAssetChange?.(r.assetId);
                          onFocusAssetOnGlobe(r.assetId);
                        }}
                        className={`cursor-pointer transition ${
                          r.assetId === targetAssetId ? 'bg-[#1B7F79]/20 text-white' : 'hover:bg-slate-900/50 text-slate-200'
                        }`}
                      >
                        <td className="py-1.5 px-3 font-sans">
                          <div className="font-medium text-white">{r.assetId}</div>
                          <div className="text-[10px] text-slate-400 truncate max-w-[150px]">{r.assetName}</div>
                        </td>
                        <td className="py-1.5 px-2.5 text-right">{r.baselineValue}</td>
                        <td className="py-1.5 px-2.5 text-right text-amber-300">{r.scenarioValue}</td>
                        {compareMode === 'ab' && (
                          <td className="py-1.5 px-2.5 text-right text-purple-300">{r.scenarioBValue}</td>
                        )}
                        <td className="py-1.5 px-2.5 text-right">
                          {compareMode === 'ab'
                            ? `${r.abDiff >= 0 ? '+' : ''}${r.abDiff}`
                            : `${r.delta >= 0 ? '+' : ''}${r.delta}`}
                        </td>
                        <td className="py-1.5 px-2.5 capitalize">{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Saved Stress Simulation History */}
            {(categoryId === 'stress-sim' || categoryId === 'infrastructure') && history.length > 0 && (
              <div className="bg-[#040e1a] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-800 flex items-center gap-1.5 text-xs font-display font-semibold text-white">
                  <History className="w-3.5 h-3.5 text-slate-400" />
                  <span>Persisted Stress Runs ({history.length})</span>
                </div>
                <div className="divide-y divide-slate-800/70 max-h-40 overflow-y-auto text-[11px]">
                  {history.slice(0, 8).map((run) => (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => {
                        onChangeActiveRun(run);
                        onChangeDayIndex(0);
                      }}
                      className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-2 cursor-pointer ${
                        activeRun?.id === run.id ? 'bg-[#1B7F79]/20 text-white' : 'hover:bg-slate-900/50 text-slate-300'
                      }`}
                    >
                      <span className="truncate font-medium">{run.name}</span>
                      <span className="font-mono text-amber-300 shrink-0 tabular-nums">
                        Peak {run.summary.peakCompositeRisk}/100
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
