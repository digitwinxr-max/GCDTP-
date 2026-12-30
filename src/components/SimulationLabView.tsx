import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, History, Pause, Play, PlayCircle, RotateCcw, Sliders } from 'lucide-react';
import type {
  AssetRecord,
  DestineEra5ClimatePayload,
  SectorId,
  SimulationDayAssetPoint,
  SimulationRunRecord,
  TwinAsset,
} from '../types/gcdtp';
import { SectionInfoButton } from './SectionInfoButton';
import { SectorIntelligenceWorkspace } from './SectorIntelligenceWorkspace';

export type SimulationWorkspaceMode = 'stress' | SectorId;

interface SimulationLabViewProps {
  assets: TwinAsset[];
  selectedAsset: AssetRecord | null;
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
  onModeChange?: (mode: SimulationWorkspaceMode) => void;
  /** Keeps the application-level asset context in step with sector-workspace picks. */
  onAssetChange?: (assetId: string) => void;
  /** Preset handed over from Sector Intelligence; applies and runs once per nonce. */
  stressPresetRequest?: StressPresetRequest | null;
  docked?: boolean;
}

export interface StressPresetRequest {
  nonce: number;
  source: string;
  preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  };
}

const PRESETS = [
  {
    id: 'flood',
    label: 'Flood: 55 mm/day × 3d',
    rainMm: 55,
    tempDelta: 0,
    durationDays: 3,
    horizonDays: 14,
  },
  {
    id: 'drought',
    label: 'Drought: 0 mm/day × 30d, +2 °C',
    rainMm: 0,
    tempDelta: 2,
    durationDays: 30,
    horizonDays: 30,
  },
  {
    id: 'heatwave',
    label: 'Heatwave: +7 °C × 7d',
    rainMm: 0,
    tempDelta: 7,
    durationDays: 7,
    horizonDays: 14,
  },
] as const;

export const SimulationLabView: React.FC<SimulationLabViewProps> = ({
  assets,
  selectedAsset,
  activeRun,
  dayIndex,
  onChangeActiveRun,
  onChangeDayIndex,
  onFocusAssetOnGlobe,
  onHighlightNativeGridCell,
  onModeChange,
  onAssetChange,
  stressPresetRequest = null,
  docked = false,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<SimulationWorkspaceMode>('stress');
  const [targetScope, setTargetScope] = useState<'portfolio' | 'asset'>('portfolio');
  const [targetAssetId, setTargetAssetId] = useState<string>(
    selectedAsset?.asset.id ?? assets[0]?.id ?? 'WAT-002'
  );
  const [rainMm, setRainMm] = useState(55);
  const [tempDelta, setTempDelta] = useState(0);
  const [durationDays, setDurationDays] = useState(3);
  const [horizonDays, setHorizonDays] = useState(14);
  const [playing, setPlaying] = useState(false);
  const [running, setRunning] = useState(false);
  const [destineLoading, setDestineLoading] = useState(false);
  const [destineNotice, setDestineNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<SimulationRunRecord[]>([]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/simulate')
      .then((r) => r.json())
      .then((data: { runs?: SimulationRunRecord[] }) => {
        if (!mounted || !Array.isArray(data.runs)) return;
        setHistory(data.runs);
        if (!activeRun && data.runs.length > 0) {
          onChangeActiveRun(data.runs[0]);
        }
      })
      .catch(() => {
        // ignore transient error
      });
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const executeSimulation = async (overrideParams?: {
    name?: string;
    rainMm: number;
    tempDelta: number;
    durationDays: number;
    horizonDays: number;
  }) => {
    setRunning(true);
    setError(null);
    const p = overrideParams ?? {
      rainMm,
      tempDelta,
      durationDays,
      horizonDays,
    };
    try {
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name:
            p.name ||
            `${targetScope === 'asset' ? targetAssetId : 'Portfolio'} · ${p.rainMm} mm/d · ${p.tempDelta >= 0 ? `+${p.tempDelta}` : p.tempDelta} °C · ${p.durationDays}d`,
          scope: targetScope,
          targetAssetId: targetScope === 'asset' ? targetAssetId : undefined,
          rainMmPerDay: p.rainMm,
          tempDeltaC: p.tempDelta,
          durationDays: p.durationDays,
          horizonDays: p.horizonDays,
        }),
      });
      if (!res.ok) {
        throw new Error(`Simulation endpoint returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as { run?: SimulationRunRecord };
      if (data.run) {
        onChangeActiveRun(data.run);
        onChangeDayIndex(0);
        setHistory((prev) => [data.run!, ...prev.filter((r) => r.id !== data.run!.id)].slice(0, 20));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const appliedPresetNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!stressPresetRequest) return;
    if (appliedPresetNonce.current === stressPresetRequest.nonce) return;
    appliedPresetNonce.current = stressPresetRequest.nonce;
    const { preset } = stressPresetRequest;
    setWorkspaceMode('stress');
    onModeChange?.('stress');
    setRainMm(preset.rainMmPerDay);
    setTempDelta(preset.tempDeltaC);
    setDurationDays(preset.durationDays);
    setHorizonDays(preset.horizonDays);
    setDestineNotice(`Applied ${preset.name} from ${stressPresetRequest.source}.`);
    void executeSimulation({
      name: preset.name,
      rainMm: preset.rainMmPerDay,
      tempDelta: preset.tempDeltaC,
      durationDays: preset.durationDays,
      horizonDays: preset.horizonDays,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stressPresetRequest]);

  const activeHorizon = activeRun?.params.horizonDays ?? horizonDays;
  const clampedDay = Math.min(dayIndex, Math.max(0, activeHorizon - 1));

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      onChangeDayIndex(clampedDay + 1 >= activeHorizon ? 0 : clampedDay + 1);
    }, 650);
    return () => window.clearInterval(timer);
  }, [playing, clampedDay, activeHorizon, onChangeDayIndex]);

  // Day ranking from persisted backend simulation run
  const dayRanking: SimulationDayAssetPoint[] = useMemo(() => {
    if (!activeRun) return [];
    return activeRun.results
      .filter((pt) => pt.day === clampedDay)
      .sort((a, b) => b.compositeRisk - a.compositeRisk);
  }, [activeRun, clampedDay]);

  return (
    <div
      className={`h-full w-full overflow-y-auto bg-slate-950 text-slate-100 ${
        docked ? 'p-3.5' : 'p-4 md:p-6'
      }`}
    >
      <div className={`${docked ? 'space-y-4' : 'max-w-7xl mx-auto space-y-5'}`}>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 ${
            docked ? 'pb-3' : 'pb-4'
          }`}
        >
          <div>
            <div className="flex items-center gap-2">
              <h1 className={`${docked ? 'text-base' : 'text-lg'} font-display font-bold text-white`}>
                Simulation Lab
              </h1>
              <SectionInfoButton guideId="simulation-lab" align="left" />
            </div>
            <p className="text-xs text-slate-300 mt-1">
              {workspaceMode === 'stress'
                ? docked
                  ? 'Persisted water-balance and thermal stress runs animate live on the CesiumJS globe.'
                  : 'Persisted hydrological water-balance and thermal stress engine. Saved runs sync across the portfolio and 3D globe.'
                : 'GCDTP sector intelligence modules · Historical climate reanalysis, multi-model projections & terrain elevation models.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg p-1">
            {(
              [
                { id: 'stress', label: 'Stress Sim' },
                { id: 'mining', label: 'Mining' },
                { id: 'agriculture', label: 'Agriculture' },
                { id: 'energy', label: 'Renewable Energy' },
                { id: 'water', label: 'Climate Intelligence' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setWorkspaceMode(m.id);
                  onModeChange?.(m.id);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                  workspaceMode === m.id
                    ? 'bg-[#1B7F79] text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {workspaceMode === 'stress' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={running}
                onClick={() => {
                  setRainMm(preset.rainMm);
                  setTempDelta(preset.tempDelta);
                  setDurationDays(preset.durationDays);
                  setHorizonDays(preset.horizonDays);
                  void executeSimulation({
                    name: preset.label,
                    rainMm: preset.rainMm,
                    tempDelta: preset.tempDelta,
                    durationDays: preset.durationDays,
                    horizonDays: preset.horizonDays,
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-[#1B7F79] text-xs font-medium text-slate-200 hover:text-white cursor-pointer transition disabled:opacity-50"
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              disabled={running || destineLoading}
              onClick={async () => {
                setDestineLoading(true);
                setError(null);
                setDestineNotice(null);
                try {
                  const res = await fetch(
                    `/api/destine/climate?assetId=${encodeURIComponent(targetAssetId)}`
                  );
                  const data = (await res.json().catch(() => null)) as
                    | (DestineEra5ClimatePayload & { error?: string })
                    | null;
                  if (!res.ok || !data?.recommendedScenario) {
                    throw new Error(data?.error || `Climate anomaly fetch failed (HTTP ${res.status})`);
                  }
                  const s = data.recommendedScenario;
                  setRainMm(s.rainMmPerDay);
                  setTempDelta(s.tempDeltaC);
                  setDurationDays(s.durationDays);
                  setHorizonDays(s.horizonDays);
                  setDestineNotice(
                    `GCDTP Climate Anomaly (${data.assetId}): ${data.latest12MeanTempC} °C mean (${
                      data.tempAnomalyC !== null
                        ? `${data.tempAnomalyC >= 0 ? '+' : ''}${data.tempAnomalyC} °C anomaly`
                        : 'baseline'
                    }), ${data.latest12TotalPrecipMm} mm/yr (${
                      data.precipAnomalyPct !== null
                        ? `${data.precipAnomalyPct >= 0 ? '+' : ''}${data.precipAnomalyPct}%`
                        : 'n/a'
                    }).`
                  );
                  await executeSimulation({
                    name: s.name,
                    rainMm: s.rainMmPerDay,
                    tempDelta: s.tempDeltaC,
                    durationDays: s.durationDays,
                    horizonDays: s.horizonDays,
                  });
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : 'Climate anomaly preset failed.'
                  );
                } finally {
                  setDestineLoading(false);
                }
              }}
              className="px-2.5 py-1.5 rounded-lg bg-sky-950/70 border border-sky-500/40 hover:border-sky-400 text-xs font-medium text-sky-100 hover:text-white cursor-pointer transition disabled:opacity-50 flex items-center gap-1.5"
            >
              <Globe className="w-3.5 h-3.5 text-sky-400" />
              <span>{destineLoading ? 'Loading Climate...' : 'Climate Anomaly Preset'}</span>
            </button>
          </div>
          )}
          {workspaceMode === 'stress' && destineNotice && (
            <div className="w-full px-3 py-1.5 rounded-lg bg-sky-950/40 border border-sky-500/30 text-xs text-sky-200">
              {destineNotice}
            </div>
          )}
        </div>

        {workspaceMode !== 'stress' ? (
          <SectorIntelligenceWorkspace
            sector={workspaceMode}
            assets={assets}
            selectedAssetId={selectedAsset?.asset.id ?? null}
            onAssetChange={onAssetChange}
            onFocusAssetOnGlobe={onFocusAssetOnGlobe}
            onHighlightNativeGridCell={(bounds, label, subtitle) =>
              onHighlightNativeGridCell?.(bounds, label, subtitle)
            }
            onApplyStressPreset={async (preset) => {
              setRainMm(preset.rainMmPerDay);
              setTempDelta(preset.tempDeltaC);
              setDurationDays(preset.durationDays);
              setHorizonDays(preset.horizonDays);
              setDestineNotice(`Applied ${preset.name} to Stress Simulation Lab.`);
              setWorkspaceMode('stress');
              onModeChange?.('stress');
              await executeSimulation({
                name: preset.name,
                rainMm: preset.rainMmPerDay,
                tempDelta: preset.tempDeltaC,
                durationDays: preset.durationDays,
                horizonDays: preset.horizonDays,
              });
            }}
          />
        ) : (
        <div className={docked ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-12 gap-5'}>
          {/* Controls & Run History */}
          <div className={docked ? 'space-y-4' : 'lg:col-span-5 space-y-4'}>
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-[#1B7F79]" />
                  <h2 className="text-sm font-display font-semibold text-white">
                    Scenario parameters
                  </h2>
                </div>
                <button
                  id="run-simulation-btn"
                  type="button"
                  disabled={running}
                  onClick={() => void executeSimulation()}
                  className="px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <PlayCircle className="w-3.5 h-3.5" />
                  <span>{running ? 'Running...' : 'Run & save'}</span>
                </button>
              </div>

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTargetScope('portfolio')}
                  className={`py-2 px-3 rounded-lg text-xs font-medium border cursor-pointer transition ${
                    targetScope === 'portfolio'
                      ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Whole portfolio
                </button>
                <button
                  type="button"
                  onClick={() => setTargetScope('asset')}
                  className={`py-2 px-3 rounded-lg text-xs font-medium border cursor-pointer transition ${
                    targetScope === 'asset'
                      ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Single asset
                </button>
              </div>

              {targetScope === 'asset' && (
                <div className="space-y-1.5">
                  <label htmlFor="sim-asset-select" className="text-xs text-slate-300 block">
                    Target asset
                  </label>
                  <select
                    id="sim-asset-select"
                    value={targetAssetId}
                    onChange={(e) => setTargetAssetId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 cursor-pointer"
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.id} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span>Event rainfall</span>
                    <span className="font-mono text-white tabular-nums">{rainMm} mm/day</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    value={rainMm}
                    onChange={(e) => setRainMm(Number(e.target.value))}
                    className="w-full accent-[#1B7F79] cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span>Temperature anomaly</span>
                    <span className="font-mono text-white tabular-nums">
                      {tempDelta >= 0 ? `+${tempDelta}` : tempDelta} °C
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-3}
                    max={10}
                    step={0.5}
                    value={tempDelta}
                    onChange={(e) => setTempDelta(Number(e.target.value))}
                    className="w-full accent-[#D9A441] cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span>Event duration</span>
                    <span className="font-mono text-white tabular-nums">{durationDays} days</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={30}
                    step={1}
                    value={durationDays}
                    onChange={(e) => setDurationDays(Number(e.target.value))}
                    className="w-full accent-[#1B7F79] cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span>Horizon</span>
                    <span className="font-mono text-white tabular-nums">{horizonDays} days</span>
                  </div>
                  <input
                    type="range"
                    min={7}
                    max={60}
                    step={1}
                    value={horizonDays}
                    onChange={(e) => setHorizonDays(Number(e.target.value))}
                    className="w-full accent-[#1B7F79] cursor-pointer"
                  />
                </div>
              </div>

              {/* Playback bar */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">
                    Timeline day{' '}
                    <span className="font-mono text-white tabular-nums">
                      {clampedDay + 1} / {activeHorizon}
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPlaying((p) => !p)}
                      className="px-2.5 py-1 rounded-lg bg-[#1B7F79] text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
                    >
                      {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{playing ? 'Pause' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        onChangeDayIndex(0);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, activeHorizon - 1)}
                  step={1}
                  value={clampedDay}
                  onChange={(e) => onChangeDayIndex(Number(e.target.value))}
                  className="w-full accent-sky-400 cursor-pointer"
                />
              </div>
            </div>

            {/* Persisted Simulation History */}
            <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#D9A441]" />
                  <h2 className="text-sm font-display font-semibold text-white">
                    Saved simulation runs ({history.length})
                  </h2>
                </div>
                {activeRun && (
                  <button
                    type="button"
                    onClick={() => onChangeActiveRun(null)}
                    className="text-xs text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    Clear overlay
                  </button>
                )}
              </div>

              {history.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No persisted runs yet. Choose a preset or click &ldquo;Run &amp; save&rdquo;.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {history.map((run) => {
                    const selected = activeRun?.id === run.id;
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => {
                          onChangeActiveRun(run);
                          onChangeDayIndex(0);
                        }}
                        className={`w-full text-left p-2.5 rounded-lg border text-xs transition cursor-pointer ${
                          selected
                            ? 'bg-[#1B7F79]/20 border-[#1B7F79] text-white'
                            : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium truncate">{run.name}</span>
                          <span className="font-mono text-amber-300 tabular-nums shrink-0">
                            Peak {run.summary.peakCompositeRisk}/100
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 flex justify-between">
                          <span>Peak asset: {run.summary.peakAssetId}</span>
                          <span className="font-mono tabular-nums">
                            {run.createdAt.slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Ranked Output */}
          <div
            className={`${
              docked ? '' : 'lg:col-span-7'
            } bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-4`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-display font-semibold text-white">
                  {activeRun ? activeRun.name : 'Select or run a simulation'}
                </h2>
                <p className="text-xs text-slate-300">
                  {activeRun
                    ? `Day ${clampedDay + 1} (${dayRanking[0]?.date ?? ''}) · Peak risk ${activeRun.summary.peakCompositeRisk}/100 (${activeRun.summary.peakAssetName})`
                    : 'Trigger a preset above to run the backend hydrological water-balance simulation.'}
                </p>
              </div>
              {dayRanking[0] && (
                <button
                  type="button"
                  onClick={() => onFocusAssetOnGlobe(dayRanking[0].assetId)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-xs font-medium text-teal-300 cursor-pointer"
                >
                  Focus top impacted on globe
                </button>
              )}
            </div>

            {dayRanking.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 border border-slate-800 rounded-xl bg-slate-900/40">
                Click a scenario preset or &ldquo;Run &amp; save&rdquo; to execute and persist a scenario.
              </div>
            ) : (
              <div className="space-y-2.5">
                {dayRanking.map((row) => (
                  <button
                    key={row.assetId}
                    type="button"
                    onClick={() => onFocusAssetOnGlobe(row.assetId)}
                    className="w-full text-left p-3 rounded-lg bg-slate-900/60 border border-slate-800 hover:border-[#1B7F79] transition cursor-pointer space-y-1.5"
                  >
                    <div className={`flex ${docked ? 'flex-col gap-1' : 'items-center justify-between gap-2'} text-xs`}>
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-slate-300 shrink-0">{row.assetId}</span>
                          <span className="font-medium text-white truncate">{row.assetName}</span>
                        </div>
                        {docked && (
                          <span className="font-mono text-white font-semibold tabular-nums shrink-0">
                            {row.compositeRisk}/100
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 font-mono text-slate-200 tabular-nums shrink-0">
                        <span className="text-sky-300">F {row.floodIndex}</span>
                        <span className="text-amber-300">D {row.droughtIndex}</span>
                        <span className="text-rose-300">H {row.heatIndex}</span>
                        {!docked && (
                          <span className="text-white font-semibold">{row.compositeRisk}/100</span>
                        )}
                      </div>
                    </div>
                    <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          row.compositeRisk >= 75
                            ? 'bg-rose-500'
                            : row.compositeRisk >= 55
                            ? 'bg-amber-500'
                            : row.compositeRisk >= 30
                            ? 'bg-sky-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${row.compositeRisk}%` }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
