import React from 'react';
import {
  Sparkles,
  X,
  AlertTriangle,
  Radio,
  ShieldCheck,
  Terminal,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { STORY_STAGES } from '../data/gcdtpData';
import { AssetRecord, ToastAlert } from '../types/gcdtp';
import { SADC_ASSETS } from '../data/gcdtpData';

export const WORKFLOW_STEPS = [
  {
    step_id: 'STEP-001',
    step_name: 'Situation Overview',
    description:
      'Review sample SADC baseline infrastructure records across power generation complexes, transmission corridors, and reservoir basins.',
    input_action: 'Review administrative profiles and baseline sample indicators.',
    analysis_output: 'Sample regional twins indexed for multi-hazard scenario exploration.',
    decision_point: 'Identify systems with highest sample baseline fragility index.',
  },
  {
    step_id: 'STEP-002',
    step_name: 'Layer Exploration',
    description:
      'Trigger sample Climate Risk overlays (drought anomaly indexes, flood risk, heat stress) over utility corridors.',
    input_action: 'Select sample climate and hydrological hazard layers on the catalog checklist.',
    analysis_output: 'Sample scenario hazard intersection highlighted near Gaborone Reservoir (>85/100 demo severity).',
    decision_point: 'Inspect asset coordinates showing high sample combined risk scores.',
  },
  {
    step_id: 'STEP-003',
    step_name: 'Asset Inspection',
    description:
      'Examine sample engineering models (Gaborone Dam, Morupule B, Phakalane Solar) alongside live Open-Meteo point weather nodes.',
    input_action: 'Select asset markers on the 3D globe or review sample diagnostics.',
    analysis_output: 'Sample turbine thermal load & reservoir evaporation scenario displayed.',
    decision_point: 'Prioritize preventive adaptation scenarios for demonstration review.',
  },
  {
    step_id: 'STEP-004',
    step_name: 'Corridor Risk Sync',
    description:
      'Evaluate sample transboundary road and energy corridor scenarios (Kazungula Bridge, Plumtree Interconnector) under ambient stress.',
    input_action: 'Toggle sample logistics & structural corridor overlays.',
    analysis_output: 'Sample transboundary freight and power corridor resilience scores reviewed.',
    decision_point: 'Explore SADC corridor redundancy options.',
  },
  {
    step_id: 'STEP-005',
    step_name: 'GEE Gaborone Sandbox',
    description:
      'Inspect unconnected GEE Sandbox sample overlays (NDVI canopy, NDBI footprint, Landsat LST rectangle) inside Gaborone CBD — separate from the live Planetary Computer Sentinel-2 L2A layer.',
    input_action: 'Activate Gaborone EO Sandbox sample layers (no live GEE connection).',
    analysis_output: 'Illustrative CBD bounding-box heat & canopy demo overlays shown.',
    decision_point: 'Compare sample sandbox with verified Gaborone ADM2 Sentinel-2 L2A (PC) imagery.',
  },
  {
    step_id: 'STEP-006',
    step_name: 'ESG & CapEx Scoring',
    description:
      'Review green-bond and multi-lateral adaptation readiness sample scores across water and energy portfolios.',
    input_action: 'Review sample Investment Readiness (IRR) & ESG metrics.',
    analysis_output: 'North-South Carrier & Gaborone Dam sample scores exceed 82/100 ESG.',
    decision_point: 'Evaluate sample green climate financing scenarios.',
  },
  {
    step_id: 'STEP-007',
    step_name: 'Capital Outcomes',
    description:
      'Compile a scenario resilience briefing and review simulated target risk reduction from Critical to Nominal.',
    input_action: 'Trigger GeoAI Recommendation Briefing (Gemini live or static fallback).',
    analysis_output: 'Scenario adaptation briefing generated on demand.',
    decision_point: 'Review recommended adaptation planning actions.',
  },
];

interface WorkflowDrawerProps {
  currentStepId: string;
  onStepChange: (stepId: string) => void;
  onTriggerGemini: () => void;
  isAiLoading: boolean;
  onClose: () => void;
}

export const WorkflowDrawer: React.FC<WorkflowDrawerProps> = ({
  currentStepId,
  onStepChange,
  onTriggerGemini,
  isAiLoading,
  onClose,
}) => {
  const activeStep =
    WORKFLOW_STEPS.find((s) => s.step_id === currentStepId) ?? WORKFLOW_STEPS[0];

  return (
    <div
      id="gcdtp-flow-container"
      className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3 shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
        <div>
          <span className="text-[9px] font-mono font-bold text-[#1B7F79] uppercase tracking-widest block">
            7-STAGE DEMONSTRATION FLOW
          </span>
          <h3 className="text-xs font-display font-bold text-slate-100 mt-0.5">
            {activeStep.step_id}: {activeStep.step_name}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer"
          title="Collapse flow panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap gap-1">
        {WORKFLOW_STEPS.map((step, i) => {
          const active = step.step_id === currentStepId;
          return (
            <button
              key={step.step_id}
              type="button"
              onClick={() => onStepChange(step.step_id)}
              className={`px-2 py-1 rounded font-mono text-[9px] font-bold transition cursor-pointer ${
                active
                  ? 'bg-[#1B7F79] text-white'
                  : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              0{i + 1}
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-300 leading-relaxed">{activeStep.description}</p>

      <div className="grid grid-cols-1 gap-1.5 bg-slate-950/60 border border-slate-800/80 rounded-lg p-2.5 text-[10px] font-mono">
        <div className="text-slate-400">
          <span className="text-teal-400 font-bold">OUTPUT:</span> {activeStep.analysis_output}
        </div>
        <div className="text-slate-400">
          <span className="text-[#D9A441] font-bold">DECISION:</span> {activeStep.decision_point}
        </div>
      </div>

      <button
        type="button"
        onClick={onTriggerGemini}
        disabled={isAiLoading}
        className="w-full py-2 px-3 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 disabled:opacity-50 text-white font-mono text-[10px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition"
      >
        <Sparkles className="w-3.5 h-3.5 text-[#D9A441]" />
        <span>{isAiLoading ? 'Synthesizing GeoAI Briefing...' : 'Generate Gemini Recommendation'}</span>
      </button>
    </div>
  );
};

interface AiBriefingPanelProps {
  reportText: string | null;
  isLoading: boolean;
  error: string | null;
  source?: 'gemini' | 'fallback' | null;
  onClose: () => void;
}

export const AiBriefingPanel: React.FC<AiBriefingPanelProps> = ({
  reportText,
  isLoading,
  error,
  source,
  onClose,
}) => {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3 shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
        <div>
          <span className="text-[10px] font-mono font-bold text-[#D9A441] uppercase tracking-widest block">
            STRATEGIC RECOMMENDATION ADVISOR
          </span>
          <h3 className="text-xs font-display font-bold text-slate-100 mt-0.5">
            GeoAI Executive Briefing
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer"
          title="Collapse advisor panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto max-h-48 text-[11px] text-slate-300 leading-relaxed whitespace-pre-wrap bg-slate-950/50 border border-slate-800/80 rounded-lg p-3">
        {isLoading ? (
          <div className="text-teal-400 font-mono text-xs animate-pulse">
            Requesting GeoAI Strategic Advisor briefing over Botswana scenario context...
          </div>
        ) : error ? (
          <div className="text-red-400 font-mono text-xs">{error}</div>
        ) : reportText ? (
          reportText
        ) : (
          <div className="text-slate-400">
            Select any stage in the 7-Stage Demonstration Flow and click{' '}
            <strong className="text-slate-200">Generate Gemini Recommendation</strong> to compile a
            scenario-based resilience intervention briefing.
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-400 border-t border-slate-800/70 pt-2">
        <span className="flex items-center gap-1 text-slate-300 font-semibold">
          <ShieldCheck className="w-3.5 h-3.5 text-[#1B7F79]" />
          DEMO DECISION BRIEFING
        </span>
        <span
          className={
            source === 'gemini'
              ? 'text-teal-400 font-bold'
              : source === 'fallback'
              ? 'text-amber-400 font-bold'
              : 'text-slate-500'
          }
        >
          {source === 'gemini'
            ? 'SOURCE: GEMINI API (LIVE)'
            : source === 'fallback'
            ? 'SOURCE: STATIC FALLBACK'
            : 'SOURCE: ON DEMAND'}
        </span>
      </div>
    </div>
  );
};

interface ToastContainerProps {
  toasts: ToastAlert[];
  onDismiss: (id: string) => void;
  onSelectAssetById?: (assetId: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  onSelectAssetById,
}) => {
  return (
    <div
      id="sbip-toast-container"
      className="fixed bottom-14 right-4 z-50 flex flex-col gap-2 max-w-[290px] w-full pointer-events-none select-none"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const isCritical = toast.type === 'critical';
          const isInfo = toast.type === 'info';
          const heading =
            toast.category ||
            (isCritical ? 'CRITICAL ALERT' : isInfo ? 'SYSTEM NOTICE' : 'SYSTEM WARNING');
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, x: 50, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 100, scale: 0.9 }}
              className={`pointer-events-auto border rounded-xl p-3 shadow-2xl backdrop-blur-md flex flex-col gap-2 ${
                isCritical
                  ? 'border-red-500/40 bg-red-950/90 glow-panel-red'
                  : isInfo
                  ? 'border-[#1B7F79]/45 bg-slate-950/95'
                  : 'border-amber-500/40 bg-amber-950/90 glow-panel-amber'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] font-mono font-bold tracking-wider uppercase text-slate-300 flex items-center gap-1">
                  <Radio className="w-2.5 h-2.5 text-slate-400" />
                  <span>{heading}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  className="p-0.5 hover:bg-white/10 rounded text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    isCritical ? 'text-red-400' : 'text-amber-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="font-display font-bold text-[11px] text-amber-50">
                    {toast.assetName}{' '}
                    <span className="font-mono text-[8px] text-slate-400">{toast.asset_id}</span>
                  </div>
                  <p className="text-slate-300 text-4xs mt-0.5 leading-relaxed">{toast.message}</p>
                </div>
              </div>
              {onSelectAssetById && toast.asset_id !== 'reset' && toast.asset_id !== 'global' && (
                <button
                  type="button"
                  onClick={() => onSelectAssetById(toast.asset_id)}
                  className="py-1 px-2 rounded text-4xs font-mono font-bold uppercase border border-white/15 bg-slate-950/50 text-slate-200 hover:bg-slate-900 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Terminal className="w-3 h-3" />
                  <span>ENGAGE HOTSPOT INSPECTOR</span>
                </button>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

interface SimulationWalkthroughBarProps {
  currentYear: number;
  onChangeYear: (yr: number) => void;
  onSelectAsset: (asset: AssetRecord | null) => void;
  onStepChange: (stepId: string) => void;
  onSetLayers: (layers: string[]) => void;
  onClose: () => void;
  storyIndex: number;
  onStoryIndexChange: (idx: number) => void;
}

export const SimulationWalkthroughBar: React.FC<SimulationWalkthroughBarProps> = ({
  onChangeYear,
  onSelectAsset,
  onStepChange,
  onSetLayers,
  onClose,
  storyIndex,
  onStoryIndexChange,
}) => {
  const stage = STORY_STAGES[storyIndex] ?? STORY_STAGES[0];

  const goToStage = (idx: number) => {
    const next = STORY_STAGES[idx];
    if (!next) return;
    onStoryIndexChange(idx);
    onChangeYear(next.year);
    onStepChange(next.stepId);
    onSetLayers(next.activeLayers);
    if (next.assetId) {
      const found = SADC_ASSETS.find((a) => a.asset_id === next.assetId) ?? null;
      onSelectAsset(found);
    } else {
      onSelectAsset(null);
    }
  };

  return (
    <div className="bg-slate-900 border border-[#1B7F79]/50 rounded-xl p-4 space-y-3 shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-[#1B7F79]/20 border border-[#1B7F79]/40 font-mono text-[8.5px] font-bold text-[#1B7F79]">
            {stage.pillar}
          </span>
          <span className="font-mono text-[9px] text-[#D9A441] font-bold">
            STORY {storyIndex + 1} / {STORY_STAGES.length} · {stage.year}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={storyIndex === 0}
            onClick={() => goToStage(storyIndex - 1)}
            className="p-1 rounded bg-slate-950 border border-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={storyIndex === STORY_STAGES.length - 1}
            onClick={() => goToStage(storyIndex + 1)}
            className="p-1 rounded bg-slate-950 border border-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div>
        <h4 className="font-display font-bold text-sm text-white">{stage.title}</h4>
        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">{stage.description}</p>
      </div>

      <div className="grid grid-cols-3 gap-2 font-mono text-center bg-slate-950/60 border border-slate-800 rounded-lg p-2">
        <div>
          <div className="text-[8px] text-slate-500 uppercase">{stage.metrics.label1}</div>
          <div className="text-xs font-bold text-amber-400 mt-0.5">{stage.metrics.value1}</div>
        </div>
        <div className="border-l border-slate-800">
          <div className="text-[8px] text-slate-500 uppercase">{stage.metrics.label2}</div>
          <div className="text-xs font-bold text-cyan-400 mt-0.5">{stage.metrics.value2}</div>
        </div>
        <div className="border-l border-slate-800">
          <div className="text-[8px] text-slate-500 uppercase">{stage.metrics.label3}</div>
          <div className="text-xs font-bold text-emerald-400 mt-0.5">{stage.metrics.value3}</div>
        </div>
      </div>
    </div>
  );
};
