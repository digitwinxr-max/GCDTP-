import React from 'react';
import { ArrowLeft, MapPin, Pickaxe, Sprout, Sun, Waves } from 'lucide-react';
import type { SectorId, TwinAsset } from '../types/gcdtp';
import type { ExternalLayerRequest } from './CesiumGlobe';
import {
  sectorCard,
  sectorSectionsFor,
  type SectorWorkspaceSection,
} from '../utils/sectorIntelligence';
import { SectorIntelligenceWorkspace } from './SectorIntelligenceWorkspace';

interface SectorIntelligenceViewProps {
  sector: SectorId;
  section: SectorWorkspaceSection;
  assets: TwinAsset[];
  selectedAssetId: string | null;
  onSectionChange: (section: SectorWorkspaceSection) => void;
  onAssetChange: (assetId: string) => void;
  onOpenLanding: () => void;
  onReturnToCommandCentre: () => void;
  onFocusAssetOnGlobe: (assetId: string) => void;
  onActivateGlobeLayer?: (request: Omit<ExternalLayerRequest, 'nonce'>) => void;
  onHighlightNativeGridCell: (
    bounds: [number, number, number, number],
    label: string,
    subtitle?: string
  ) => void;
  onApplyStressPreset: (preset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  }) => Promise<void> | void;
}

function sectorIcon(sector: SectorId): React.ReactNode {
  switch (sector) {
    case 'mining':
      return <Pickaxe className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
    case 'agriculture':
      return <Sprout className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
    case 'energy':
      return <Sun className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
    case 'water':
      return <Waves className="w-3.5 h-3.5 text-cyan-300 shrink-0" />;
  }
}

export const SectorIntelligenceView: React.FC<SectorIntelligenceViewProps> = ({
  sector,
  section,
  assets,
  selectedAssetId,
  onSectionChange,
  onAssetChange,
  onOpenLanding,
  onReturnToCommandCentre,
  onFocusAssetOnGlobe,
  onActivateGlobeLayer,
  onHighlightNativeGridCell,
  onApplyStressPreset,
}) => {
  const card = sectorCard(sector);
  const sections = sectorSectionsFor(sector);
  const contextAsset = assets.find((asset) => asset.id === selectedAssetId) ?? null;

  return (
    <div className="space-y-3 text-xs">
      <div className="bg-[#040e1a] border border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenLanding}
            className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>All sectors</span>
          </button>
          <span className="text-slate-600">/</span>
          {sectorIcon(sector)}
          <h2 className="text-sm font-display font-semibold text-white truncate">{card.label}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-400 hidden sm:inline">Context asset</span>
          <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 font-mono text-[11px] text-slate-100">
            {contextAsset ? `${contextAsset.id} — ${contextAsset.name}` : 'default'}
          </span>
          <button
            type="button"
            onClick={onReturnToCommandCentre}
            className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <MapPin className="w-3 h-3 text-teal-400" />
            <span>Return to Command Centre</span>
          </button>
        </div>
      </div>

      {sections.length > 0 && (
        <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-2 space-y-1.5">
          <div
            role="tablist"
            aria-label={`${card.label} sub-workspaces`}
            className="flex flex-wrap items-center gap-1"
          >
            {sections.map((item) => {
              const active = item.id === section;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSectionChange(item.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                    active
                      ? 'bg-[#1B7F79] text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-slate-500 px-0.5">
            {sections.find((item) => item.id === section)?.description}
          </p>
        </div>
      )}

      <SectorIntelligenceWorkspace
        sector={sector}
        section={section}
        assets={assets}
        selectedAssetId={selectedAssetId}
        onAssetChange={onAssetChange}
        onFocusAssetOnGlobe={onFocusAssetOnGlobe}
        onActivateGlobeLayer={onActivateGlobeLayer}
        onHighlightNativeGridCell={onHighlightNativeGridCell}
        onApplyStressPreset={onApplyStressPreset}
      />
    </div>
  );
};
