import React, { useState } from 'react';
import {
  Box,
  Camera,
  Check,
  Columns2,
  Map as MapIcon,
  Mountain,
  RotateCcw,
  Share2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { BasemapMode } from '../globe/viewer';
import type { AssetRecord, SimulationRunRecord } from '../types/gcdtp';

interface MapToolbarProps {
  basemapMode: BasemapMode;
  onChangeBasemapMode: (mode: BasemapMode) => void;
  hasIonToken: boolean;
  terrainEnabled: boolean;
  onToggleTerrain: () => void;
  extrudePolygons: boolean;
  onToggleExtrudePolygons: () => void;
  splitCompare: boolean;
  onToggleSplitCompare: () => void;
  onResetCamera: () => void;
  onSnapshotPng: () => void;
}

const BASEMAP_OPTIONS: Array<{ id: BasemapMode; label: string; requiresIon?: boolean }> = [
  { id: 'ion-aerial', label: 'Cesium ion Aerial', requiresIon: true },
  { id: 'satellite', label: 'ArcGIS Imagery' },
  { id: 'dark', label: 'Carto Dark' },
  { id: 'light', label: 'Carto Light' },
];

export const MapToolbar: React.FC<MapToolbarProps> = ({
  basemapMode,
  onChangeBasemapMode,
  hasIonToken,
  terrainEnabled,
  onToggleTerrain,
  extrudePolygons,
  onToggleExtrudePolygons,
  splitCompare,
  onToggleSplitCompare,
  onResetCamera,
  onSnapshotPng,
}) => {
  const [basemapMenuOpen, setBasemapMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const visibleBasemapOptions = BASEMAP_OPTIONS.filter((opt) => !opt.requiresIon || hasIonToken);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const btnBase =
    'w-10 h-10 rounded-lg border flex items-center justify-center transition cursor-pointer shrink-0';

  return (
    <div
      id="map-toolbar"
      role="toolbar"
      aria-label="Map controls"
      className="relative flex items-center gap-1.5 bg-slate-950/92 backdrop-blur-md border border-slate-800 rounded-xl p-1.5 shadow-2xl"
    >
      {/* Basemap Menu */}
      <div className="relative">
        <button
          id="toolbar-basemap-btn"
          type="button"
          onClick={() => setBasemapMenuOpen((v) => !v)}
          aria-label="Switch basemap"
          aria-expanded={basemapMenuOpen}
          title={`Basemap: ${
            BASEMAP_OPTIONS.find((b) => b.id === basemapMode)?.label ?? basemapMode
          }`}
          className={`${btnBase} ${
            basemapMenuOpen
              ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
              : 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700'
          }`}
        >
          <MapIcon className="w-4 h-4" />
        </button>

        {basemapMenuOpen && (
          <div className="absolute right-0 mt-2 w-44 bg-slate-950/98 border border-slate-800 rounded-xl p-1.5 shadow-2xl z-30 space-y-1">
            <div className="px-2 py-1 text-xs font-semibold text-slate-300 border-b border-slate-800">
              Basemap
            </div>
            {visibleBasemapOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChangeBasemapMode(opt.id);
                  setBasemapMenuOpen(false);
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium flex items-center justify-between cursor-pointer ${
                  basemapMode === opt.id
                    ? 'bg-[#1B7F79]/25 text-teal-200 border border-[#1B7F79]'
                    : 'text-slate-200 hover:bg-slate-900'
                }`}
              >
                <span>{opt.label}</span>
                {basemapMode === opt.id && <Check className="w-3.5 h-3.5 text-teal-300" />}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Terrain DEM Toggle (enabled only when VITE_CESIUM_ION_TOKEN present) */}
      <button
        id="toolbar-terrain-btn"
        type="button"
        disabled={!hasIonToken}
        onClick={onToggleTerrain}
        aria-label="Toggle 3D terrain"
        aria-pressed={terrainEnabled}
        title={
          hasIonToken
            ? terrainEnabled
              ? 'Cesium World Terrain DEM: On (click to use Ellipsoid)'
              : 'Cesium World Terrain DEM: Off (click to enable)'
            : '3D Terrain requires VITE_CESIUM_ION_TOKEN'
        }
        className={`${btnBase} ${
          !hasIonToken
            ? 'bg-slate-900/50 border-slate-800/70 text-slate-500 cursor-not-allowed'
            : terrainEnabled
            ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
            : 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700'
        }`}
      >
        <Mountain className="w-4 h-4" />
      </button>

      {/* 3D Extrude Polygons Toggle */}
      <button
        id="toolbar-extrude-btn"
        type="button"
        onClick={onToggleExtrudePolygons}
        aria-label="Toggle 3D polygon extrusion"
        aria-pressed={extrudePolygons}
        title={extrudePolygons ? '3D polygon extrusion: On' : '3D polygon extrusion: Off'}
        className={`${btnBase} ${
          extrudePolygons
            ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
            : 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700'
        }`}
      >
        <Box className="w-4 h-4" />
      </button>

      {/* Split Compare Toggle */}
      <button
        id="toolbar-split-btn"
        type="button"
        onClick={onToggleSplitCompare}
        aria-label="Toggle split baseline comparison"
        aria-pressed={splitCompare}
        title={splitCompare ? 'Exit split baseline comparison' : 'Split baseline vs target comparison'}
        className={`${btnBase} ${
          splitCompare
            ? 'bg-[#1B7F79] border-[#1B7F79] text-white'
            : 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700'
        }`}
      >
        <Columns2 className="w-4 h-4" />
      </button>

      {/* Reset Camera */}
      <button
        id="toolbar-reset-btn"
        type="button"
        onClick={onResetCamera}
        aria-label="Reset camera view"
        title="Reset camera to Botswana overview"
        className={`${btnBase} bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700`}
      >
        <RotateCcw className="w-4 h-4" />
      </button>

      {/* Copy Share Link */}
      <button
        id="toolbar-share-btn"
        type="button"
        onClick={() => void handleCopyShareLink()}
        aria-label="Copy share link"
        title={copiedLink ? 'Share link copied!' : 'Copy shareable link with current view'}
        className={`${btnBase} ${
          copiedLink
            ? 'bg-emerald-900/70 border-emerald-500 text-emerald-200'
            : 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700'
        }`}
      >
        {copiedLink ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
      </button>

      {/* PNG Snapshot */}
      <button
        id="toolbar-snapshot-btn"
        type="button"
        onClick={onSnapshotPng}
        aria-label="Export PNG snapshot"
        title="Download PNG snapshot of 3D globe"
        className={`${btnBase} bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700`}
      >
        <Camera className="w-4 h-4" />
      </button>
    </div>
  );
};

export const SplitCompareOverlay: React.FC<{
  splitPct: number;
  onChangeSplitPct: (pct: number) => void;
  effectiveSimRun: SimulationRunRecord | null;
  activeDate: string;
  todayStr: string;
  activeH3Resolution: 4 | 5;
  h3Metric: string;
}> = ({
  splitPct,
  onChangeSplitPct,
  effectiveSimRun,
  activeDate,
  todayStr,
  activeH3Resolution,
  h3Metric,
}) => (
  <div className="absolute inset-0 pointer-events-none z-10">
    <div
      className="absolute inset-y-0 right-0 bg-amber-950/15 backdrop-contrast-110 border-l-2 border-[#D9A441]"
      style={{ width: `${100 - splitPct}%` }}
    >
      <div className="absolute top-[72px] right-3 bg-slate-950/90 border border-[#D9A441]/50 rounded-lg px-3 py-1.5 text-xs text-amber-200 shadow-lg">
        <div className="font-semibold">
          {effectiveSimRun ? `Scenario: ${effectiveSimRun.name}` : `Target Date: ${activeDate}`}
        </div>
        <div className="text-xs font-mono text-slate-300">
          {effectiveSimRun
            ? `Peak ${effectiveSimRun.summary.peakCompositeRisk}/100 (${effectiveSimRun.summary.peakAssetId})`
            : `H3 res-${activeH3Resolution} · ${h3Metric.toUpperCase()}`}
        </div>
      </div>
    </div>
    <div className="absolute top-3 left-3 bg-slate-950/90 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 shadow-lg">
      <div className="font-semibold">Baseline Reference</div>
      <div className="text-xs font-mono text-slate-400">Stored DB ({todayStr})</div>
    </div>
    <div className="pointer-events-auto absolute bottom-14 left-1/2 -translate-x-1/2 bg-slate-950/90 border border-slate-700 rounded-full px-3 py-1 flex items-center gap-2 text-xs text-slate-200 shadow-xl">
      <span>Swipe</span>
      <input
        type="range"
        min={15}
        max={85}
        value={splitPct}
        onChange={(e) => onChangeSplitPct(Number(e.target.value))}
        aria-label="Split comparison position"
        className="w-32 accent-[#D9A441] cursor-pointer"
      />
      <span className="font-mono text-xs tabular-nums">{splitPct}%</span>
    </div>
  </div>
);

export const HoverAssetCard: React.FC<{
  hoveredAsset: AssetRecord | null;
  hoverPos: { x: number; y: number } | null;
  simScore?: number;
}> = ({ hoveredAsset, hoverPos, simScore }) => (
  <AnimatePresence>
    {hoveredAsset && hoverPos && (() => {
      const hoverRisk = simScore ?? hoveredAsset.score?.compositeRisk ?? null;
      return (
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -4 }}
          style={{
            position: 'absolute',
            left: Math.min(hoverPos.x + 15, 360),
            top: Math.max(hoverPos.y - 100, 12),
          }}
          className="z-40 w-56 bg-[#0b121f]/95 border border-slate-700 rounded-lg p-3 shadow-2xl backdrop-blur-md pointer-events-none"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 mb-1.5 text-xs">
            <span className="font-mono font-semibold text-slate-300">{hoveredAsset.asset.id}</span>
            <span className="px-1.5 py-0.5 rounded text-xs capitalize bg-slate-800 text-slate-200">
              {hoveredAsset.score?.riskLevel ?? 'low'}
            </span>
          </div>
          <h4 className="font-display font-semibold text-slate-100 text-xs leading-tight mb-1">
            {hoveredAsset.asset.name}
          </h4>
          <p className="text-slate-300 text-xs truncate mb-2">{hoveredAsset.asset.location}</p>
          <div className="flex items-center justify-between border-t border-slate-800 pt-1.5 text-xs text-slate-300">
            <span>Composite risk</span>
            <span className="font-mono text-white font-semibold tabular-nums">
              {hoverRisk !== null ? `${hoverRisk}/100` : '—'}
            </span>
          </div>
        </motion.div>
      );
    })()}
  </AnimatePresence>
);
