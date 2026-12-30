import React, { useState } from 'react';
import {
  BookOpen,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Droplets,
  Flame,
  Layers,
  LayoutGrid,
  Route,
  SlidersHorizontal,
  ThermometerSun,
  X,
} from 'lucide-react';
import type { DemoModeId, PolygonRiskRecord } from '../types/gcdtp';
import { LayerManagerDrawer, type LayerManagerDrawerProps } from './LayerManagerDrawer';
import { ClimateExplorerDrawer, type ClimateExplorerDrawerProps } from './ClimateExplorerDrawer';
import { SectionInfoButton } from './SectionInfoButton';

export type ActiveLeftDrawer = 'climate' | 'views' | 'layers' | 'models' | 'advisor' | 'story' | null;

interface IconRailProps {
  activeDrawer: ActiveLeftDrawer;
  onSelectDrawer: (drawer: Exclude<ActiveLeftDrawer, null>) => void;
  activeLayerCount: number;
  modelCount?: number;
  storyTourActive: boolean;
}

export const IconRail: React.FC<IconRailProps> = ({
  activeDrawer,
  onSelectDrawer,
  activeLayerCount,
  modelCount = 0,
  storyTourActive,
}) => {
  const items: Array<{
    id: Exclude<ActiveLeftDrawer, null>;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    highlight?: boolean;
  }> = [
    {
      id: 'climate',
      label: 'Climate Explorer',
      icon: <ThermometerSun className="w-4 h-4" />,
    },
    {
      id: 'views',
      label: 'Views',
      icon: <LayoutGrid className="w-4 h-4" />,
    },
    {
      id: 'layers',
      label: 'Layers',
      icon: <Layers className="w-4 h-4" />,
      badge: activeLayerCount > 0 ? activeLayerCount : undefined,
    },
    {
      id: 'models',
      label: '3D Models',
      icon: <Box className="w-4 h-4" />,
      badge: modelCount > 0 ? modelCount : undefined,
    },
    {
      id: 'advisor',
      label: 'Advisor',
      icon: <Compass className="w-4 h-4" />,
    },
    {
      id: 'story',
      label: 'Story',
      icon: <Route className="w-4 h-4" />,
      highlight: storyTourActive,
    },
  ];

  return (
    <aside
      aria-label="Map workspace tools"
      className="w-12 shrink-0 h-full bg-[#020a14] border-r border-slate-800/90 flex flex-col items-center py-2.5 gap-2 z-30 select-none"
    >
      {items.map((item) => {
        const active = activeDrawer === item.id;
        return (
          <button
            key={item.id}
            id={`rail-btn-${item.id}`}
            type="button"
            onClick={() => onSelectDrawer(item.id)}
            aria-label={item.label}
            aria-pressed={active}
            title={item.label}
            className={`relative w-10 h-10 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              active
                ? 'bg-[#1B7F79] border-[#1B7F79] text-white shadow-md'
                : item.highlight
                ? 'bg-[#D9A441]/15 border-[#D9A441]/60 text-[#D9A441] hover:bg-[#D9A441]/25'
                : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
            }`}
          >
            {item.icon}
            {item.badge !== undefined && (
              <span
                className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-xs font-mono font-semibold flex items-center justify-center tabular-nums ${
                  active
                    ? 'bg-slate-950 text-teal-200 border border-teal-400/60'
                    : 'bg-[#1B7F79] text-white'
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </aside>
  );
};

export interface ViewsPanelProps {
  demoMode: DemoModeId;
  onSelectView: (mode: DemoModeId) => void;
  onRunPreset: (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => Promise<void> | void;
  adm1Ranking: PolygonRiskRecord[];
  catchmentSummary: {
    count: number;
    peak: PolygonRiskRecord | undefined;
    avgStore: number;
  } | null;
  heatAdvisory: {
    hotHexCount: number;
    peakAnom: number;
    estTmax: number;
    deratePct: number;
    engScore: number;
  };
  onClose: () => void;
}

const VIEW_PRESETS: Array<{
  id: DemoModeId;
  title: string;
  description: string;
  icon: React.ReactNode;
  accentClass: string;
}> = [
  {
    id: 'drought-hex',
    title: 'Drought hex map',
    description: 'Botswana H3 drought grid + ADM1 district ranking.',
    icon: <Flame className="w-4 h-4 text-amber-400" />,
    accentClass: 'border-amber-400/70 bg-amber-950/35 text-amber-100',
  },
  {
    id: 'catchment-flood',
    title: 'Catchment flood',
    description: 'HydroBASINS L7 catchments + HydroRIVERS + reservoir footprints.',
    icon: <Droplets className="w-4 h-4 text-sky-400" />,
    accentClass: 'border-sky-400/70 bg-sky-950/35 text-sky-100',
  },
  {
    id: 'heat-anomaly',
    title: 'Heat anomaly',
    description: 'ERA5 30-year DOY anomaly with > +5 °C 3D extrusion.',
    icon: <ThermometerSun className="w-4 h-4 text-rose-400" />,
    accentClass: 'border-rose-400/70 bg-rose-950/35 text-rose-100',
  },
  {
    id: 'none',
    title: 'Custom view',
    description: 'Clear view presets and control layers manually.',
    icon: <SlidersHorizontal className="w-4 h-4 text-teal-300" />,
    accentClass: 'border-[#1B7F79] bg-[#1B7F79]/20 text-teal-100',
  },
];

export const ViewsPanel: React.FC<ViewsPanelProps> = ({
  demoMode,
  onSelectView,
  onRunPreset,
  adm1Ranking,
  catchmentSummary,
  heatAdvisory,
  onClose,
}) => {
  const [busy, setBusy] = useState(false);
  const [adm1Open, setAdm1Open] = useState(true);

  const handleRun = async (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => {
    setBusy(true);
    try {
      await onRunPreset(preset);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col w-full h-full bg-[#040e1a]/98 border-r border-slate-800 text-slate-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <LayoutGrid className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Operational Views
            </h2>
            <p className="text-xs text-slate-300 truncate">
              Curated hazard presets &amp; live readouts
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <SectionInfoButton guideId="views" align="right" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Views panel"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        <div className="space-y-2">
          {VIEW_PRESETS.map((preset) => {
            const active = demoMode === preset.id;
            return (
              <button
                key={preset.id}
                id={`view-preset-${preset.id}`}
                type="button"
                onClick={() => onSelectView(preset.id)}
                className={`w-full text-left p-3 rounded-xl border transition cursor-pointer flex items-start gap-2.5 ${
                  active
                    ? preset.accentClass
                    : 'bg-slate-900/70 border-slate-800 text-slate-200 hover:border-slate-700'
                }`}
              >
                <span className="mt-0.5 shrink-0">{preset.icon}</span>
                <div className="min-w-0">
                  <div className="font-semibold text-xs text-white">{preset.title}</div>
                  <p className="text-xs text-slate-300 mt-0.5 leading-snug">
                    {preset.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {demoMode === 'drought-hex' && (
          <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-amber-200">Drought readouts</span>
              <button
                type="button"
                onClick={() => setAdm1Open((v) => !v)}
                className="text-teal-300 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <span>ADM1 ranking</span>
                {adm1Open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void handleRun({
                  name: 'No rain 30 days',
                  rainMmPerDay: 0,
                  tempDeltaC: 2,
                  durationDays: 30,
                  horizonDays: 30,
                })
              }
              className="w-full px-3 py-2 rounded-lg bg-amber-600/25 border border-amber-400/50 text-amber-200 hover:bg-amber-600/35 font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Running stress scenario...' : 'Simulate: No rain 30 days'}
            </button>
            {adm1Open && adm1Ranking.length > 0 && (
              <div className="max-h-44 overflow-y-auto space-y-1 bg-slate-950/70 border border-slate-800 rounded-lg p-2.5">
                {adm1Ranking.slice(0, 6).map((d, idx) => (
                  <div key={d.polygonId} className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 truncate">
                      {idx + 1}. {d.polygonId.replace('BWA-ADM1-', '')}
                    </span>
                    <span className="font-mono text-amber-300 tabular-nums shrink-0">
                      {d.drought}/100
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {demoMode === 'catchment-flood' && (
          <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2.5">
            <span className="font-semibold text-sky-200 block">Catchment readouts</span>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void handleRun({
                  name: 'Storm 55 mm × 3d',
                  rainMmPerDay: 55,
                  tempDeltaC: 0,
                  durationDays: 3,
                  horizonDays: 14,
                })
              }
              className="w-full px-3 py-2 rounded-lg bg-sky-600/25 border border-sky-400/50 text-sky-200 hover:bg-sky-600/35 font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Running stress scenario...' : 'Simulate: Storm 55 mm × 3d'}
            </button>
            {catchmentSummary && (
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-300">Peak basin inflow</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {catchmentSummary.peak?.inflowM3s ?? 0} m³/s
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-300">Mean basin water store</span>
                  <span className="font-mono text-teal-300 tabular-nums">
                    {catchmentSummary.avgStore} mm
                  </span>
                </div>
              </div>
            )}
            <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200 leading-snug">
              <strong>Okavango Delta guardrail:</strong> Seasonal Zambezi/Cubango flood pulse is tracked as hydro-pulse baseline — not a flash-flood alert.
            </div>
          </div>
        )}

        {demoMode === 'heat-anomaly' && (
          <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2.5">
            <span className="font-semibold text-rose-200 block">Thermal anomaly readouts</span>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void handleRun({
                  name: 'Heatwave +7 °C × 7d',
                  rainMmPerDay: 0,
                  tempDeltaC: 7,
                  durationDays: 7,
                  horizonDays: 14,
                })
              }
              className="w-full px-3 py-2 rounded-lg bg-rose-600/25 border border-rose-400/50 text-rose-200 hover:bg-rose-600/35 font-medium cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Running stress scenario...' : 'Simulate: Heatwave +7 °C × 7d'}
            </button>
            <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-300">Extruded hexes (&gt; +5 °C)</span>
                <span className="font-mono text-rose-300 tabular-nums">{heatAdvisory.hotHexCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Morupule B (ENG-001) derating</span>
                <span className="font-mono text-amber-300 tabular-nums">
                  -{heatAdvisory.deratePct}% @ {heatAdvisory.estTmax}°C
                </span>
              </div>
              <p className="text-slate-300 leading-snug pt-1 border-t border-slate-800">
                Advisory: {heatAdvisory.estTmax >= 36 ? 'Mandatory shade & hydration breaks (high heat stress).' : 'Monitor dry-cooling tower delta-T above 35 °C.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export interface StoryStopItem {
  title: string;
  caption: string;
  demoMode: DemoModeId;
  flyTarget: string;
}

interface StoryPanelProps {
  stops: StoryStopItem[];
  activeIndex: number;
  onSelectStop: (idx: number) => void;
  onStep: (delta: number) => void;
  onClose: () => void;
}

export const StoryPanel: React.FC<StoryPanelProps> = ({
  stops,
  activeIndex,
  onSelectStop,
  onStep,
  onClose,
}) => {
  const current = stops[activeIndex] ?? stops[0];

  return (
    <div className="flex flex-col w-full h-full bg-[#040e1a]/98 border-r border-slate-800 text-slate-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-[#D9A441] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Guided Story Tour
            </h2>
            <p className="text-xs text-slate-300 truncate font-mono tabular-nums">
              Stop {activeIndex + 1} of {stops.length}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <SectionInfoButton guideId="story" align="right" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Story panel"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {current && (
          <div className="p-3.5 rounded-xl bg-slate-900/80 border border-[#D9A441]/50 space-y-2.5">
            <div className="font-mono text-xs text-[#D9A441]">
              Active chapter ({activeIndex + 1}/{stops.length})
            </div>
            <h3 className="font-display font-semibold text-sm text-white leading-snug">
              {current.title}
            </h3>
            <p className="text-slate-200 leading-relaxed">{current.caption}</p>
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => onStep(-1)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                onClick={() => onStep(1)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 text-white font-medium flex items-center gap-1 cursor-pointer"
              >
                <span>Next stop</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-slate-300 px-0.5">All stops</div>
          {stops.map((stop, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={stop.title}
                type="button"
                onClick={() => onSelectStop(idx)}
                className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer ${
                  isActive
                    ? 'bg-[#D9A441]/15 border-[#D9A441]/60 text-white'
                    : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                <div className="font-medium text-xs">{stop.title}</div>
                <div className="text-xs text-slate-400 mt-0.5 line-clamp-2">{stop.caption}</div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const LeftWorkspaceDock: React.FC<{
  activeDrawer: ActiveLeftDrawer;
  onSelectDrawer: (drawer: Exclude<ActiveLeftDrawer, null>) => void;
  onCloseDrawer: () => void;
  activeLayerCount: number;
  modelCount?: number;
  storyTourActive: boolean;
  demoMode: DemoModeId;
  onChangeDemoMode: (mode: DemoModeId) => void;
  onRunPreset: ViewsPanelProps['onRunPreset'];
  adm1Ranking: PolygonRiskRecord[];
  catchmentSummary: ViewsPanelProps['catchmentSummary'];
  heatAdvisory: ViewsPanelProps['heatAdvisory'];
  layerDrawerProps: LayerManagerDrawerProps;
  climateDrawerProps?: ClimateExplorerDrawerProps;
  modelsDrawerContent?: React.ReactNode;
  advisorDrawerContent?: React.ReactNode;
  storyStops: StoryStopItem[];
  storyStopIdx: number;
  onSelectStoryStop: (idx: number) => void;
  onStepStoryTour: (delta: number) => void;
}> = ({
  activeDrawer,
  onSelectDrawer,
  onCloseDrawer,
  activeLayerCount,
  modelCount = 0,
  storyTourActive,
  demoMode,
  onChangeDemoMode,
  onRunPreset,
  adm1Ranking,
  catchmentSummary,
  heatAdvisory,
  layerDrawerProps,
  climateDrawerProps,
  modelsDrawerContent,
  advisorDrawerContent,
  storyStops,
  storyStopIdx,
  onSelectStoryStop,
  onStepStoryTour,
}) => (
  <>
    <IconRail
      activeDrawer={activeDrawer}
      onSelectDrawer={onSelectDrawer}
      activeLayerCount={activeLayerCount}
      modelCount={modelCount}
      storyTourActive={storyTourActive}
    />
    {activeDrawer && (
      <div className="fixed inset-y-14 left-12 right-0 z-50 md:inset-auto md:w-80 lg:static lg:w-80 shrink-0 h-full">
        {activeDrawer === 'climate' && climateDrawerProps && (
          <ClimateExplorerDrawer {...climateDrawerProps} />
        )}
        {activeDrawer === 'views' && (
          <ViewsPanel
            demoMode={demoMode}
            onSelectView={onChangeDemoMode}
            onRunPreset={onRunPreset}
            adm1Ranking={adm1Ranking}
            catchmentSummary={catchmentSummary}
            heatAdvisory={heatAdvisory}
            onClose={onCloseDrawer}
          />
        )}
        {activeDrawer === 'layers' && <LayerManagerDrawer {...layerDrawerProps} />}
        {activeDrawer === 'models' && modelsDrawerContent}
        {activeDrawer === 'advisor' && advisorDrawerContent}
        {activeDrawer === 'story' && (
          <StoryPanel
            stops={storyStops}
            activeIndex={storyStopIdx}
            onSelectStop={onSelectStoryStop}
            onStep={onStepStoryTour}
            onClose={onCloseDrawer}
          />
        )}
      </div>
    )}
  </>
);
