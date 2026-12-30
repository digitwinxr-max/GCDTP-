import React from 'react';
import {
  ArrowRight,
  Compass,
  Layers,
  MapPin,
  Pickaxe,
  Sprout,
  Sun,
  Waves,
} from 'lucide-react';
import type { OverviewPayload, SectorId, TwinAsset } from '../types/gcdtp';
import {
  SECTOR_CARDS,
  sectorAvailabilityFromOverview,
  type AvailabilityState,
  type SectorCardDefinition,
} from '../utils/sectorIntelligence';

interface SectorIntelligenceLandingProps {
  overview: OverviewPayload | null;
  assets: TwinAsset[];
  selectedAssetId: string | null;
  onOpenSector: (sector: SectorId) => void;
  onOpenCommandCentre: () => void;
}

function sectorIcon(sector: SectorId): React.ReactNode {
  switch (sector) {
    case 'mining':
      return <Pickaxe className="w-4 h-4 text-amber-300 shrink-0" />;
    case 'agriculture':
      return <Sprout className="w-4 h-4 text-emerald-300 shrink-0" />;
    case 'energy':
      return <Sun className="w-4 h-4 text-sky-300 shrink-0" />;
    case 'water':
      return <Waves className="w-4 h-4 text-cyan-300 shrink-0" />;
  }
}

const AVAILABILITY_DOT: Record<AvailabilityState, string> = {
  live: 'bg-emerald-400',
  'on-demand': 'bg-sky-400',
  partial: 'bg-amber-400',
  unavailable: 'bg-rose-400',
};

const AVAILABILITY_TEXT: Record<AvailabilityState, string> = {
  live: 'text-emerald-300',
  'on-demand': 'text-sky-300',
  partial: 'text-amber-300',
  unavailable: 'text-rose-300',
};

const AVAILABILITY_LABEL: Record<AvailabilityState, string> = {
  live: 'live',
  'on-demand': 'on-demand',
  partial: 'partial',
  unavailable: 'unavailable',
};

const SectorCard: React.FC<{
  card: SectorCardDefinition;
  signals: ReturnType<typeof sectorAvailabilityFromOverview>;
  onOpen: () => void;
}> = ({ card, signals, onOpen }) => (
  <article
    className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 flex flex-col gap-3 hover:border-[#1B7F79]/70 transition"
    aria-label={card.label}
  >
    <header className="flex items-start gap-2 border-b border-slate-800 pb-2.5">
      {sectorIcon(card.sector)}
      <div className="min-w-0">
        <h3 className="text-sm font-display font-semibold text-white leading-snug">{card.label}</h3>
        <p className="text-[10px] font-mono text-slate-500">sector: {card.sector}</p>
      </div>
    </header>

    <p className="text-[11px] text-slate-300 leading-relaxed">{card.description}</p>

    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-500">
        <Layers className="w-3 h-3" />
        <span>Supported capabilities</span>
      </div>
      <ul className="space-y-1 text-[11px] text-slate-300">
        {card.capabilities.map((capability) => (
          <li key={capability} className="flex gap-1.5">
            <span className="text-[#1B7F79] shrink-0" aria-hidden="true">
              ·
            </span>
            <span>{capability}</span>
          </li>
        ))}
      </ul>
    </div>

    <div className="space-y-1">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">Data availability</div>
      <ul className="space-y-1.5">
        {signals.map((signal) => (
          <li key={signal.label} className="text-[11px] leading-tight">
            <span className="flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${AVAILABILITY_DOT[signal.state]}`} />
              <span className="text-slate-200 truncate">{signal.label}</span>
            </span>
            <span
              className={`block pl-3 font-mono text-[10px] break-words ${AVAILABILITY_TEXT[signal.state]}`}
            >
              {AVAILABILITY_LABEL[signal.state]} · {signal.detail}
            </span>
          </li>
        ))}
      </ul>
    </div>

    {card.caveats.length > 0 && (
      <ul className="space-y-1 text-[10px] text-amber-200/85 leading-relaxed border-t border-slate-800 pt-2">
        {card.caveats.map((caveat) => (
          <li key={caveat}>{caveat}</li>
        ))}
      </ul>
    )}

    <button
      type="button"
      onClick={onOpen}
      className="mt-auto w-full px-3 py-2 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/85 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
    >
      <span>Open {card.shortLabel} workspace</span>
      <ArrowRight className="w-3.5 h-3.5" />
    </button>
  </article>
);

export const SectorIntelligenceLanding: React.FC<SectorIntelligenceLandingProps> = ({
  overview,
  assets,
  selectedAssetId,
  onOpenSector,
  onOpenCommandCentre,
}) => {
  const contextAsset = assets.find((asset) => asset.id === selectedAssetId) ?? null;

  return (
    <div className="space-y-4 text-xs">
      <div className="bg-[#040e1a] border border-slate-800 rounded-xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#1B7F79] shrink-0" />
            <div>
              <h2 className="text-sm font-display font-semibold text-white">Sector Intelligence</h2>
              <p className="text-[11px] text-slate-400">
                GCDTP Spatial Analytics · Reanalysis (~11 km) · Climate Projections (~78–185 km) · Terrain Surface (~90 m)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCommandCentre}
            className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-[#1B7F79] text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <MapPin className="w-3 h-3 text-teal-400" />
            <span>Command Centre</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">
          Four operational GCDTP sector workspaces combining climate reanalysis, multi-model projections,
          hydrology, and terrain intelligence. Each card opens its dedicated workspace while preserving
          the active portfolio asset context from the Command Centre.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-500">Context asset:</span>
          {contextAsset ? (
            <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-slate-100 font-mono">
              {contextAsset.id} — {contextAsset.name}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-slate-400">
              none selected — each workspace opens on its default asset
            </span>
          )}
          <span className="text-slate-500">
            {overview ? `${overview.assets.length} portfolio assets` : 'loading portfolio…'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {SECTOR_CARDS.map((card) => (
          <SectorCard
            key={card.sector}
            card={card}
            signals={sectorAvailabilityFromOverview(card, overview)}
            onOpen={() => onOpenSector(card.sector)}
          />
        ))}
      </div>

      <p className="text-[10px] text-slate-500 leading-relaxed">
        Availability indicators are read from the live connector registry. Sector results are screening
        indicators derived from reanalysis, coarse-grid projections and 90 m surface models — they are not
        engineering-grade, bankable or statutory assessments. Dynamical climate digital twins are not used by these workspaces.
      </p>
    </div>
  );
};
