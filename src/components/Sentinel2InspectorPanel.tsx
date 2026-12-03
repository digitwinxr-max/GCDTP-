import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  MapPin,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  formatNdviRangeLabel,
  getNdviLegendGradientCss,
  SENTINEL2_NDVI_SPEC,
} from '../data/sentinel2Config';
import {
  AoiBoundaryRecord,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from '../types/gcdtp';

interface Sentinel2InspectorPanelProps {
  verifiedAois: AoiBoundaryRecord[];
  selectedAoi: AoiBoundaryRecord | null;
  onSelectAoi: (aoiId: string) => void;
  unconfiguredAois: AoiBoundaryRecord[];
  s2Mode: Sentinel2Mode;
  onChangeMode: (mode: Sentinel2Mode) => void;
  overlayOpacity: number;
  onChangeOpacity: (alpha: number) => void;
  s2Status: StacSearchStatus;
  s2StatusMessage: string | null;
  s2Scene: Sentinel2SceneMetadata | null;
  s2TileWarning: string | null;
  onRefreshStac: () => void;
  onZoomAoi: () => void;
  onClose: () => void;
}

export const Sentinel2InspectorPanel: React.FC<Sentinel2InspectorPanelProps> = ({
  verifiedAois,
  selectedAoi,
  onSelectAoi,
  unconfiguredAois,
  s2Mode,
  onChangeMode,
  overlayOpacity,
  onChangeOpacity,
  s2Status,
  s2StatusMessage,
  s2Scene,
  s2TileWarning,
  onRefreshStac,
  onZoomAoi,
  onClose,
}) => {
  const [showUnconfiguredAois, setShowUnconfiguredAois] = useState(false);

  return (
    <div className="absolute top-3 left-9 z-20 w-80 max-h-[calc(100%-64px)] overflow-y-auto bg-slate-950/95 backdrop-blur-md border border-cyan-500/30 rounded-xl p-3 text-white flex flex-col gap-2.5 shadow-2xl font-mono">
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-cyan-400" />
          <div>
            <div className="text-[9.5px] font-bold text-cyan-300 uppercase tracking-wider">
              Real EO · Planetary Computer
            </div>
            <div className="text-[8px] text-slate-400">
              STAC API · Sentinel-2 L2A (Polygon Clipped)
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onZoomAoi}
            className="px-1.5 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/35 text-[8px] text-cyan-200 hover:bg-cyan-900/70 flex items-center gap-1 cursor-pointer"
            title="Zoom globe camera to verified AOI boundary"
          >
            <MapPin className="w-2.5 h-2.5" />
            <span>Zoom AOI</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            title="Hide Sentinel-2 L2A panel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {verifiedAois.length > 0 && (
        <div className="space-y-1 text-[8.5px]">
          <label
            htmlFor="s2-aoi-select"
            className="text-[8px] uppercase text-slate-400 font-bold tracking-wider block"
          >
            Verified AOI Boundary
          </label>
          <select
            id="s2-aoi-select"
            value={selectedAoi?.id || ''}
            onChange={(e) => onSelectAoi(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[8.5px] text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
          >
            {verifiedAois.map((aoi) => (
              <option key={aoi.id} value={aoi.id}>
                {aoi.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {selectedAoi && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1 text-[8.5px]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-slate-100 font-bold truncate">{selectedAoi.name}</span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[7.5px] font-bold uppercase flex items-center gap-1 shrink-0">
              <CheckCircle2 className="w-2.5 h-2.5" />
              Verified Polygon
            </span>
          </div>
          <div className="text-slate-400 leading-snug">
            Source: <span className="text-slate-200">{selectedAoi.source}</span>
          </div>
          <div className="text-slate-400 leading-snug">
            Attribution: <span className="text-slate-300">{selectedAoi.attribution}</span> (
            {selectedAoi.license})
          </div>
          {selectedAoi.verificationNotes && (
            <div className="text-[7.5px] text-slate-400 pt-0.5 border-t border-white/5 leading-snug">
              {selectedAoi.verificationNotes}
            </div>
          )}
        </div>
      )}

      <div className="space-y-2 border-b border-white/10 pb-2">
        <div className="grid grid-cols-2 gap-1.5 text-[8.5px]">
          <button
            type="button"
            onClick={() => onChangeMode('visual')}
            className={`px-2 py-1 rounded border font-bold cursor-pointer transition ${
              s2Mode === 'visual'
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            True Color (visual)
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('ndvi')}
            className={`px-2 py-1 rounded border font-bold cursor-pointer transition ${
              s2Mode === 'ndvi'
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {SENTINEL2_NDVI_SPEC.shortLabel}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 text-[8px] text-slate-400">
          <span>Layer Opacity ({(overlayOpacity * 100).toFixed(0)}%)</span>
          <button
            type="button"
            onClick={onRefreshStac}
            disabled={s2Status === 'loading'}
            className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-2.5 h-2.5 ${s2Status === 'loading' ? 'animate-spin text-cyan-400' : ''}`}
            />
            <span>Refresh STAC</span>
          </button>
        </div>
        <input
          type="range"
          min="0.10"
          max="0.95"
          step="0.05"
          value={overlayOpacity}
          onChange={(e) => onChangeOpacity(parseFloat(e.target.value))}
          className="w-full accent-cyan-400 h-1 bg-slate-800 rounded cursor-pointer"
        />
      </div>

      {s2Status === 'loading' && (
        <div className="p-2 rounded bg-cyan-950/40 border border-cyan-500/30 text-[8.5px] text-cyan-200">
          Querying Microsoft Planetary Computer STAC API for Sentinel-2 L2A scenes...
        </div>
      )}

      {(s2Status === 'no-scene' || s2Status === 'throttled' || s2Status === 'network-error') && (
        <div
          className={`p-2 rounded border text-[8.5px] flex items-start gap-1.5 ${
            s2Status === 'network-error'
              ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold uppercase text-[8px] mb-0.5">
              {s2Status === 'throttled'
                ? 'STAC Throttled (429)'
                : s2Status === 'no-scene'
                ? 'No Matching Scene'
                : 'STAC Network Error'}
            </div>
            <div className="leading-snug">{s2StatusMessage}</div>
          </div>
        </div>
      )}

      {s2TileWarning && (
        <div className="p-2 rounded bg-amber-950/40 border border-amber-500/40 text-[8.5px] text-amber-200 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{s2TileWarning}</span>
        </div>
      )}

      {s2Scene && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2 space-y-1 text-[8.5px]">
          <div className="flex items-center justify-between border-b border-white/5 pb-1">
            <span className="text-slate-300 font-bold uppercase text-[8px]">Selected Scene</span>
            {s2Scene.stale ? (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[7.5px] font-bold uppercase">
                Stale (&gt;30d: {s2Scene.ageDays}d)
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[7.5px] font-bold uppercase">
                {s2Scene.ageDays}d old
              </span>
            )}
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">Collection:</span>
            <span className="text-slate-200">{s2Scene.collection}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-slate-400">Item ID:</span>
            <span className="text-cyan-200 break-all text-[8px]">{s2Scene.id}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">Acquired:</span>
            <span className="text-slate-200">
              {new Date(s2Scene.datetime).toISOString().replace('T', ' ').slice(0, 16)} UTC
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">Cloud Cover:</span>
            <span className="text-slate-100 font-bold">{s2Scene.cloudCover}%</span>
          </div>
          {typeof s2Scene.aoiCoverageRatio === 'number' && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">AOI BBox Overlap:</span>
              <span className="text-slate-200">{Math.round(s2Scene.aoiCoverageRatio * 100)}%</span>
            </div>
          )}
          <div className="text-[7.5px] text-slate-400 pt-1 border-t border-white/5 leading-snug">
            Spatial Clipping: Canvas-masked strictly to the verified polygon perimeter (outside
            pixels rendered transparent).
          </div>
        </div>
      )}

      {s2Mode === 'ndvi' && (
        <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-lg p-2 space-y-1.5 text-[8.5px]">
          <div className="font-bold text-emerald-300 text-[8.5px]">{SENTINEL2_NDVI_SPEC.name}</div>
          <div className="text-slate-300">
            Formula: <span className="text-white font-bold">{SENTINEL2_NDVI_SPEC.displayFormula}</span>
          </div>
          <div className="text-slate-400">
            Units: <span className="text-slate-200">{SENTINEL2_NDVI_SPEC.units}</span> · Fixed
            Range: <span className="text-slate-200">{formatNdviRangeLabel()}</span>
          </div>
          <div
            className="h-2.5 w-full rounded border border-white/15"
            style={{ background: getNdviLegendGradientCss() }}
          />
          <div className="flex justify-between text-[7.5px] text-slate-300 tabular-nums">
            {SENTINEL2_NDVI_SPEC.legendStops.map((stop) => (
              <span key={stop.label}>{stop.label}</span>
            ))}
          </div>
          <div className="flex justify-between text-[7px] text-slate-400">
            {SENTINEL2_NDVI_SPEC.anchorLabels.map((lbl) => (
              <span key={lbl}>{lbl}</span>
            ))}
          </div>
          <div className="text-[7.5px] text-amber-300/90 pt-1 border-t border-white/5 leading-snug">
            {SENTINEL2_NDVI_SPEC.nonThermalDisclaimer}
          </div>
        </div>
      )}

      <div className="text-[7.5px] text-slate-400 leading-snug">
        Open-Meteo weather nodes remain separate point measurements and do not shade the AOI
        polygon.
      </div>

      <div className="border-t border-white/10 pt-1.5">
        <button
          type="button"
          onClick={() => setShowUnconfiguredAois((v) => !v)}
          className="w-full flex items-center justify-between text-[8px] text-slate-300 hover:text-white cursor-pointer"
        >
          <span className="uppercase font-bold">
            Unconfigured Sites ({unconfiguredAois.length})
          </span>
          {showUnconfiguredAois ? (
            <ChevronUp className="w-3 h-3" />
          ) : (
            <ChevronDown className="w-3 h-3" />
          )}
        </button>
        {showUnconfiguredAois && (
          <div className="mt-1.5 space-y-1.5">
            {unconfiguredAois.map((u) => (
              <div
                key={u.id}
                className="p-1.5 rounded bg-slate-900/90 border border-slate-800 text-[7.5px] space-y-0.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-200 font-semibold">{u.name}</span>
                  <span className="px-1 rounded bg-slate-800 text-amber-300 uppercase text-[7px]">
                    Unconfigured
                  </span>
                </div>
                <div className="text-slate-400 leading-snug">
                  Needed: {u.neededBoundarySource}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
