import React from 'react';
import { BarChart3, ChevronRight, Compass, Database, Globe, Sliders } from 'lucide-react';
import type { SectorId, TopLevelTab, TwinAsset } from '../types/gcdtp';

export type WorkflowStageId = 'data' | 'visualisation' | 'analysis' | 'simulation' | 'decision';

interface WorkflowPipelineBarProps {
  activeTab: TopLevelTab;
  advisorOpen: boolean;
  selectedAsset: TwinAsset | null;
  activeSector: SectorId | null;
  activeLayerCount: number;
  selectedSimCategoryLabel?: string | null;
  onSelectStage: (stage: WorkflowStageId) => void;
}

const STAGES: Array<{
  id: WorkflowStageId;
  step: string;
  label: string;
  icon: typeof Database;
}> = [
  { id: 'data', step: '01', label: 'Data', icon: Database },
  { id: 'visualisation', step: '02', label: 'Visualisation', icon: Globe },
  { id: 'analysis', step: '03', label: 'Analysis', icon: BarChart3 },
  { id: 'simulation', step: '04', label: 'Simulation', icon: Sliders },
  { id: 'decision', step: '05', label: 'Decision Intelligence', icon: Compass },
];

export function resolveActiveWorkflowStage(
  activeTab: TopLevelTab,
  advisorOpen: boolean
): WorkflowStageId {
  if (activeTab === 'data-integration') return 'data';
  if (activeTab === 'sector-intelligence') return 'analysis';
  if (activeTab === 'simulation-lab') return 'simulation';
  if (activeTab === 'command-centre' && advisorOpen) return 'decision';
  return 'visualisation';
}

export const WorkflowPipelineBar: React.FC<WorkflowPipelineBarProps> = ({
  activeTab,
  advisorOpen,
  selectedAsset,
  activeSector,
  activeLayerCount,
  selectedSimCategoryLabel,
  onSelectStage,
}) => {
  const activeStage = resolveActiveWorkflowStage(activeTab, advisorOpen);

  return (
    <div
      id="gcdtp-workflow-pipeline"
      aria-label="GCDTP Operational Workflow"
      className="shrink-0 bg-[#020a14] border-b border-slate-800/80 px-3 md:px-5 py-1.5 flex items-center justify-between gap-2 overflow-x-auto text-[11px]"
    >
      <div className="flex items-center gap-1 min-w-0 shrink-0">
        {STAGES.map((stage, idx) => {
          const Icon = stage.icon;
          const active = activeStage === stage.id;
          return (
            <React.Fragment key={stage.id}>
              <button
                type="button"
                onClick={() => onSelectStage(stage.id)}
                className={`px-2 py-0.5 rounded-md border flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1B7F79]/25 border-[#1B7F79] text-white font-medium'
                    : 'bg-slate-900/50 border-slate-800/80 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                }`}
              >
                <span className="font-mono text-[10px] text-teal-300">{stage.step}</span>
                <Icon className="w-3 h-3 shrink-0" />
                <span>{stage.label}</span>
              </button>
              {idx < STAGES.length - 1 && (
                <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
              )}
            </React.Fragment>
          );
        })}
      </div>

      <div className="hidden md:flex items-center gap-2 font-mono text-[11px] text-slate-300 shrink-0">
        <span className="text-slate-400 font-sans">Context:</span>
        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-teal-200">
          {selectedAsset ? `${selectedAsset.id} · ${selectedAsset.name}` : 'Botswana & SADC Portfolio (16 assets)'}
        </span>
        {activeSector && (
          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-sky-200 capitalize">
            {activeSector}
          </span>
        )}
        {selectedSimCategoryLabel && (
          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-amber-200 truncate max-w-[170px]">
            {selectedSimCategoryLabel}
          </span>
        )}
        <span className="text-slate-400">{activeLayerCount} layers</span>
      </div>
    </div>
  );
};
