import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  Columns2,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Mountain,
  RotateCcw,
  Ruler,
  Search,
  Share2,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  type BasemapMode,
  type GeocoderResultItem,
  type GlobeSceneMode,
} from '../globe/viewer';
import type { AssetRecord, SimulationRunRecord } from '../types/gcdtp';
import { SectionInfoButton } from './SectionInfoButton';

type ActivePopover = 'search' | 'imagery' | 'scene' | 'environment' | null;

export interface ToolbarBasemapOption {
  id: BasemapMode;
  label: string;
  shortLabel: string;
}

interface MapToolbarProps {
  basemapOptions: ToolbarBasemapOption[];
  basemapMode: BasemapMode;
  onChangeBasemapMode: (mode: BasemapMode) => void;
  sceneMode: GlobeSceneMode;
  onChangeSceneMode: (mode: GlobeSceneMode) => void;
  terrainEnabled: boolean;
  onToggleTerrain: () => void;
  extrudePolygons: boolean;
  onToggleExtrudePolygons: () => void;
  enableLighting: boolean;
  onToggleLighting: () => void;
  enableShadows: boolean;
  onToggleShadows: () => void;
  enableAtmosphere: boolean;
  onToggleAtmosphere: () => void;
  solarHourCat: number;
  onChangeSolarHourCat: (hour: number) => void;
  verticalExaggeration: number;
  onChangeVerticalExaggeration: (value: number) => void;
  measureActive: boolean;
  onToggleMeasure: () => void;
  splitCompare: boolean;
  onToggleSplitCompare: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onSearchGeocode: (query: string) => Promise<GeocoderResultItem[]>;
  onSelectGeocodeResult: (item: GeocoderResultItem) => void;
  onResetCamera: () => void;
  onSnapshotPng: () => void;
  ionActive?: boolean;
  showOsmBuildings?: boolean;
  onToggleOsmBuildings?: () => void;
}

const SCENE_MODE_OPTIONS: Array<{ id: GlobeSceneMode; badge: string; label: string }> = [
  { id: '3d', badge: '3D', label: '3D globe' },
  { id: '2d', badge: '2D', label: '2D flat map' },
];

export const MapToolbar: React.FC<MapToolbarProps> = ({
  basemapOptions,
  basemapMode,
  onChangeBasemapMode,
  sceneMode,
  onChangeSceneMode,
  terrainEnabled,
  onToggleTerrain,
  extrudePolygons,
  onToggleExtrudePolygons,
  enableLighting,
  onToggleLighting,
  enableShadows,
  onToggleShadows,
  enableAtmosphere,
  onToggleAtmosphere,
  solarHourCat,
  onChangeSolarHourCat,
  verticalExaggeration,
  onChangeVerticalExaggeration,
  measureActive,
  onToggleMeasure,
  splitCompare,
  onToggleSplitCompare,
  isFullscreen,
  onToggleFullscreen,
  onSearchGeocode,
  onSelectGeocodeResult,
  onResetCamera,
  onSnapshotPng,
  ionActive = false,
  showOsmBuildings = false,
  onToggleOsmBuildings,
}) => {
  const effectiveBasemapOptions: ToolbarBasemapOption[] = basemapOptions;
  const engineTitle = 'CesiumJS';
  const geocoderShort = ionActive ? 'Ion' : 'OSM';
  const geocoderName = ionActive ? 'Cesium ion Geocoder' : 'OpenStreetMap Nominatim';
  const terrainName = ionActive ? 'Cesium World Terrain' : '3D terrain';
  const [openPopover, setOpenPopover] = useState<ActivePopover>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResults, setSearchResults] = useState<GeocoderResultItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const togglePopover = (key: Exclude<ActivePopover, null>) => {
    setOpenPopover((prev) => (prev === key ? null : key));
  };

  useEffect(() => {
    if (!openPopover) return;
    if (openPopover === 'search') {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
    const handleOutside = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenPopover(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [openPopover]);

  const handleRunSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    try {
      const results = await onSearchGeocode(trimmed);
      setSearchResults(results);
      if (results.length === 0) {
        setSearchError('No matching places found.');
      }
    } catch {
      setSearchError(`${geocoderName} request failed.`);
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  };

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
    'w-9 h-9 rounded-lg border flex items-center justify-center transition cursor-pointer shrink-0';
  const btnIdle = 'bg-slate-900 border-slate-800 text-slate-200 hover:text-white hover:border-slate-700';
  const btnActive = 'bg-[#1B7F79] border-[#1B7F79] text-white';

  const activeSceneBadge = SCENE_MODE_OPTIONS.find((s) => s.id === sceneMode)?.badge ?? '3D';
  const activeBasemapLabel =
    effectiveBasemapOptions.find((b) => b.id === basemapMode)?.label ?? basemapMode;
  const envCustomized =
    enableLighting || enableShadows || !enableAtmosphere || verticalExaggeration !== 1;
  const formattedSolarHour = `${String(solarHourCat).padStart(2, '0')}:00 CAT`;

  return (
    <div
      ref={toolbarRef}
      id="map-toolbar"
      role="toolbar"
      aria-label={`${engineTitle} globe controls`}
      className="relative flex flex-wrap justify-end items-center gap-1 bg-slate-950/92 backdrop-blur-md border border-slate-800 rounded-xl p-1.5 shadow-2xl max-w-full"
    >
      {/* Geocoder Search */}
      <div className="relative">
        <button
          id="toolbar-search-btn"
          type="button"
          onClick={() => togglePopover('search')}
          aria-label={`Search places with ${geocoderName}`}
          aria-expanded={openPopover === 'search'}
          title={`Search places (${geocoderName})`}
          className={`${btnBase} ${openPopover === 'search' ? btnActive : btnIdle}`}
        >
          <Search className="w-4 h-4" />
        </button>

        {openPopover === 'search' && (
          <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-32px)] bg-slate-950/98 border border-slate-800 rounded-xl p-2.5 shadow-2xl z-30 space-y-2">
            <div className="text-xs font-semibold text-slate-200 flex items-center justify-between">
              <span>Search places</span>
              <span className="font-mono text-slate-400">{geocoderShort}</span>
            </div>
            <form onSubmit={(e) => void handleRunSearch(e)} className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Gaborone, Maun, Okavango..."
                  aria-label="Search place name"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-[#1B7F79] outline-none rounded-lg pl-2.5 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setSearchError(null);
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search text"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={searchLoading || searchQuery.trim().length < 2}
                className="min-h-[32px] px-2.5 rounded-lg bg-[#1B7F79] hover:bg-[#1B7F79]/90 disabled:opacity-50 text-white text-xs font-medium cursor-pointer flex items-center justify-center"
              >
                {searchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Go'}
              </button>
            </form>
            {searchError && <p className="text-xs text-amber-300">{searchError}</p>}
            {searchResults.length > 0 && (
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-900/60">
                {searchResults.map((item, idx) => (
                  <button
                    key={`${item.displayName}-${idx}`}
                    type="button"
                    onClick={() => {
                      onSelectGeocodeResult(item);
                      setOpenPopover(null);
                    }}
                    className="w-full text-left px-2.5 py-2 text-xs text-slate-200 hover:bg-slate-800/90 hover:text-white flex items-start gap-2 cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-teal-300 shrink-0 mt-0.5" />
                    <span className="leading-snug">{item.displayName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Basemap Picker */}
      <div className="relative">
        <button
          id="toolbar-basemap-btn"
          type="button"
          onClick={() => togglePopover('imagery')}
          aria-label={`Switch ${engineTitle} basemap`}
          aria-expanded={openPopover === 'imagery'}
          title={`Basemap: ${activeBasemapLabel}`}
          className={`${btnBase} ${openPopover === 'imagery' ? btnActive : btnIdle}`}
        >
          <MapIcon className="w-4 h-4" />
        </button>

        {openPopover === 'imagery' && (
          <div className="absolute right-0 mt-2 w-64 bg-slate-950/98 border border-slate-800 rounded-xl p-1.5 shadow-2xl z-30 space-y-1">
            <div className="px-2 py-1 text-xs font-semibold text-slate-200 border-b border-slate-800 flex items-center justify-between">
              <span>Globe imagery</span>
              <span className="font-mono text-slate-400">{ionActive ? 'Ion' : 'Open'}</span>
            </div>
            {effectiveBasemapOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChangeBasemapMode(opt.id);
                  setOpenPopover(null);
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-start justify-between gap-2 cursor-pointer ${
                  basemapMode === opt.id
                    ? 'bg-[#1B7F79]/25 text-teal-100 border border-[#1B7F79]'
                    : 'text-slate-200 hover:bg-slate-900 border border-transparent'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium leading-tight">{opt.label}</div>
                  <div className="text-xs text-slate-400 leading-snug mt-0.5">
                    {opt.shortLabel}
                  </div>
                </div>
                {basemapMode === opt.id && (
                  <Check className="w-3.5 h-3.5 text-teal-300 shrink-0 mt-0.5" />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scene Mode Switcher (3D / 2D) */}
      <div className="relative">
        <button
          id="toolbar-scene-mode-btn"
          type="button"
          onClick={() => togglePopover('scene')}
          aria-label={`Switch ${engineTitle} view mode`}
          aria-expanded={openPopover === 'scene'}
          title={`View mode: ${SCENE_MODE_OPTIONS.find((s) => s.id === sceneMode)?.label ?? '3D globe'}`}
          className={`${btnBase} font-mono text-xs font-semibold ${
            openPopover === 'scene' ? btnActive : btnIdle
          }`}
        >
          {activeSceneBadge}
        </button>

        {openPopover === 'scene' && (
          <div className="absolute right-0 mt-2 w-48 bg-slate-950/98 border border-slate-800 rounded-xl p-1.5 shadow-2xl z-30 space-y-1">
            <div className="px-2 py-1 text-xs font-semibold text-slate-200 border-b border-slate-800">
              Scene projection
            </div>
            {SCENE_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChangeSceneMode(opt.id);
                  setOpenPopover(null);
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium flex items-center justify-between cursor-pointer ${
                  sceneMode === opt.id
                    ? 'bg-[#1B7F79]/25 text-teal-100 border border-[#1B7F79]'
                    : 'text-slate-200 hover:bg-slate-900 border border-transparent'
                }`}
              >
                <span>{opt.label}</span>
                {sceneMode === opt.id && <Check className="w-3.5 h-3.5 text-teal-300" />}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Terrain Toggle */}
      <button
        id="toolbar-terrain-btn"
        type="button"
        onClick={onToggleTerrain}
        aria-label={`Toggle ${terrainName}`}
        aria-pressed={terrainEnabled}
        title={
          terrainEnabled
            ? ionActive
              ? 'Cesium World Terrain: On'
              : 'Terrain: On'
            : 'Terrain: Off (Flat)'
        }
        className={`${btnBase} ${terrainEnabled ? btnActive : btnIdle}`}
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
        className={`${btnBase} ${extrudePolygons ? btnActive : btnIdle}`}
      >
        <Box className="w-4 h-4" />
      </button>

      {/* Environment, Lighting & Terrain Exaggeration */}
      <div className="relative">
        <button
          id="toolbar-environment-btn"
          type="button"
          onClick={() => togglePopover('environment')}
          aria-label="Globe lighting, shadows and atmosphere"
          aria-expanded={openPopover === 'environment'}
          title="Lighting, shadows, atmosphere and terrain exaggeration"
          className={`${btnBase} ${
            openPopover === 'environment' || envCustomized ? btnActive : btnIdle
          }`}
        >
          <Sun className="w-4 h-4" />
        </button>

        {openPopover === 'environment' && (
          <div className="absolute right-0 mt-2 w-64 bg-slate-950/98 border border-slate-800 rounded-xl p-3 shadow-2xl z-30 space-y-3 text-xs">
            <div className="font-semibold text-slate-200 border-b border-slate-800 pb-1.5">
              Globe environment
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                <span>Sun lighting</span>
                <input
                  type="checkbox"
                  checked={enableLighting}
                  onChange={onToggleLighting}
                  className="w-4 h-4 accent-[#1B7F79] cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                <span>Direct shadows</span>
                <input
                  type="checkbox"
                  checked={enableShadows}
                  onChange={onToggleShadows}
                  className="w-4 h-4 accent-[#1B7F79] cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                <span>Atmosphere &amp; stars</span>
                <input
                  type="checkbox"
                  checked={enableAtmosphere}
                  onChange={onToggleAtmosphere}
                  className="w-4 h-4 accent-[#1B7F79] cursor-pointer"
                />
              </label>
              {ionActive && onToggleOsmBuildings && (
                <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                  <span>3D Buildings (OSM)</span>
                  <input
                    id="toolbar-osm-buildings-toggle"
                    type="checkbox"
                    checked={showOsmBuildings}
                    onChange={onToggleOsmBuildings}
                    className="w-4 h-4 accent-[#1B7F79] cursor-pointer"
                  />
                </label>
              )}
            </div>

            <div className="space-y-1 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between text-slate-300">
                <span>Solar time</span>
                <span className="font-mono text-white tabular-nums">{formattedSolarHour}</span>
              </div>
              <input
                type="range"
                min={0}
                max={23}
                step={1}
                value={solarHourCat}
                onChange={(e) => onChangeSolarHourCat(Number(e.target.value))}
                aria-label="Solar time of day in Central Africa Time"
                className="w-full accent-[#D9A441] cursor-pointer"
              />
            </div>

            <div className="space-y-1 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between text-slate-300">
                <span>Vertical exaggeration</span>
                <span className="font-mono text-white tabular-nums">
                  {verticalExaggeration.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={4}
                step={0.5}
                value={verticalExaggeration}
                onChange={(e) => onChangeVerticalExaggeration(Number(e.target.value))}
                aria-label="Terrain vertical exaggeration"
                className="w-full accent-[#1B7F79] cursor-pointer"
              />
            </div>
          </div>
        )}
      </div>

      {/* Geodesic Distance Measurement */}
      <button
        id="toolbar-measure-btn"
        type="button"
        onClick={onToggleMeasure}
        aria-label="Measure geodesic distance"
        aria-pressed={measureActive}
        title={measureActive ? 'Exit distance measurement' : 'Measure distance on globe (click points)'}
        className={`${btnBase} ${measureActive ? btnActive : btnIdle}`}
      >
        <Ruler className="w-4 h-4" />
      </button>

      {/* Split Compare Toggle */}
      <button
        id="toolbar-split-btn"
        type="button"
        onClick={onToggleSplitCompare}
        aria-label="Toggle split layer comparison"
        aria-pressed={splitCompare}
        title={splitCompare ? 'Exit split comparison' : 'Compare reference imagery and overlays'}
        className={`${btnBase} ${splitCompare ? btnActive : btnIdle}`}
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
        className={`${btnBase} ${btnIdle}`}
      >
        <RotateCcw className="w-4 h-4" />
      </button>

      {/* Fullscreen */}
      <button
        id="toolbar-fullscreen-btn"
        type="button"
        onClick={onToggleFullscreen}
        aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        aria-pressed={isFullscreen}
        title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen globe'}
        className={`${btnBase} ${isFullscreen ? btnActive : btnIdle}`}
      >
        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
      </button>

      {/* Copy Share Link */}
      <button
        id="toolbar-share-btn"
        type="button"
        onClick={() => void handleCopyShareLink()}
        aria-label="Copy share link"
        title={copiedLink ? 'Share link copied' : 'Copy shareable link with current view'}
        className={`${btnBase} ${
          copiedLink
            ? 'bg-emerald-900/70 border-emerald-500 text-emerald-200'
            : btnIdle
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
        title={`Download PNG snapshot of ${engineTitle} globe`}
        className={`${btnBase} ${btnIdle}`}
      >
        <Camera className="w-4 h-4" />
      </button>

      <SectionInfoButton guideId="toolbar" align="right" />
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
  referenceLabel?: string;
}> = ({
  splitPct,
  onChangeSplitPct,
  effectiveSimRun,
  activeDate,
  todayStr,
  activeH3Resolution,
  h3Metric,
  referenceLabel = 'Bing Maps Aerial (Ion)',
}) => (
  <div className="absolute inset-0 pointer-events-none z-10">
    <div
      className="absolute inset-y-0 right-0 border-l-2 border-[#D9A441]"
      style={{ width: `${100 - splitPct}%` }}
    >
      <div className="absolute top-[112px] right-3 bg-slate-950/92 border border-[#D9A441]/50 rounded-lg px-3 py-1.5 text-xs text-amber-200 shadow-lg">
        <div className="font-semibold">
          {effectiveSimRun ? `Scenario: ${effectiveSimRun.name}` : `Overlays · ${activeDate}`}
        </div>
        <div className="text-xs font-mono text-slate-300">
          {effectiveSimRun
            ? `Peak ${effectiveSimRun.summary.peakCompositeRisk}/100 (${effectiveSimRun.summary.peakAssetId})`
            : `H3 res-${activeH3Resolution} · ${h3Metric.toUpperCase()}`}
        </div>
      </div>
    </div>
    <div className="absolute top-3 left-3 bg-slate-950/92 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 shadow-lg">
      <div className="font-semibold">{referenceLabel}</div>
      <div className="text-xs font-mono text-slate-400">Reference ({todayStr})</div>
    </div>
    <div className="pointer-events-auto absolute bottom-16 left-1/2 -translate-x-1/2 bg-slate-950/92 border border-slate-700 rounded-full px-3 py-1 flex items-center gap-2 text-xs text-slate-200 shadow-xl">
      <span>Swipe</span>
      <input
        type="range"
        min={10}
        max={90}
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
  containerWidth?: number;
  simScore?: number;
}> = ({ hoveredAsset, hoverPos, containerWidth, simScore }) => (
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
            left: Math.max(12, Math.min(hoverPos.x + 15, (containerWidth ?? 600) - 240)),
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
