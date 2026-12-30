import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Compass,
  Droplets,
  Flame,
  Globe,
  RefreshCw,
  RotateCcw,
  ThermometerSun,
  Trash2,
  Wind,
  X,
} from 'lucide-react';
import type {
  DestineEra5GridPayload,
  DestineGridMetric,
  GaboroneNotwaneHydroStatus,
  GlobeScope,
  SectorPresetId,
  TwinAsset,
} from '../types/gcdtp';
import { SECTOR_GLOBE_PRESETS } from '../data/sectorPresets';
import { isRegionalAsset } from '../data/assetMetadata';
import {
  DEFAULT_CLIMATE_OVERLAY_OPACITY,
  getPolygonRampMeta,
  type PolygonColorMetric,
} from '../utils/colorRamps';
import { CHIRPS_RAINFALL_RAMP } from '../data/chirpsConfig';
import { SectionInfoButton } from './SectionInfoButton';

export type ClimateVariableId =
  | 'temperature'
  | 'precipitation'
  | 'wind'
  | 'soil-moisture'
  | 'heat-stress'
  | 'climate-anomalies';

export type ClimateDataMode = 'historical' | 'forecast' | 'projection' | 'simulation';

interface VariableDefinition {
  id: ClimateVariableId;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
  classification: 'Reanalysis' | 'Observed' | 'Index' | 'Screening';
  resolution: string;
  units: string;
  supportedOnGlobe: boolean;
  destineMetric?: DestineGridMetric;
  layerId?: string;
  chirps?: boolean;
  legendMetric?: PolygonColorMetric;
  note: string;
  technical: {
    datasetId: string;
    sourceLabel: string;
    licence: string;
    coverage: string;
    entitlement: string;
  };
}

const VARIABLE_DEFS: VariableDefinition[] = [
  {
    id: 'climate-anomalies',
    label: 'Climate anomalies',
    shortLabel: 'Anomalies',
    icon: <Flame className="w-3.5 h-3.5" />,
    classification: 'Reanalysis',
    resolution: '0.5° Botswana grid',
    units: '°C departure vs baseline',
    supportedOnGlobe: true,
    destineMetric: 'tempAnomaly',
    layerId: 'destine-era5-grid',
    legendMetric: 'heat',
    note: '12-month departure from multi-year climatology. Near-normal values fade transparently to keep satellite imagery clear.',
    technical: {
      datasetId: 'era5-land-monthly-v0',
      sourceLabel: 'GCDTP Climate Reanalysis Grid (ERA5-Land)',
      licence: 'CC BY 4.0 / Copernicus C3S',
      coverage: 'Botswana 0.5° clipped grid (238 cells)',
      entitlement: 'Active (server-cached)',
    },
  },
  {
    id: 'temperature',
    label: 'Temperature',
    shortLabel: 'Temperature',
    icon: <ThermometerSun className="w-3.5 h-3.5" />,
    classification: 'Reanalysis',
    resolution: '0.5° Botswana grid',
    units: '°C (12-mo mean 2m air temp)',
    supportedOnGlobe: true,
    destineMetric: 'tempC',
    layerId: 'destine-era5-grid',
    legendMetric: 'tempC',
    note: 'Annualized 2 m air temperature across the national grid. Click any cell to inspect its 12-month curve.',
    technical: {
      datasetId: 'era5-land-monthly-v0',
      sourceLabel: 'GCDTP Climate Reanalysis Grid (ERA5-Land t2m)',
      licence: 'CC BY 4.0 / Copernicus C3S',
      coverage: 'Botswana 0.5° clipped grid (238 cells)',
      entitlement: 'Active (server-cached)',
    },
  },
  {
    id: 'precipitation',
    label: 'Precipitation',
    shortLabel: 'Rainfall',
    icon: <CloudRain className="w-3.5 h-3.5" />,
    classification: 'Observed',
    resolution: '0.05° native → 0.25° display',
    units: 'mm/day (ADM0-masked)',
    supportedOnGlobe: true,
    chirps: true,
    note: 'Latest satellite-gauge daily rainfall pass for Botswana and Notwane catchment. Dry cells stay transparent.',
    technical: {
      datasetId: 'CHIRPS v2.0 (daily prelim/final)',
      sourceLabel: 'UCSB CHC via Digital Earth Africa Open Data',
      licence: 'CC BY 4.0',
      coverage: 'Botswana ADM0 mask (867 cells)',
      entitlement: 'Active (public mirror)',
    },
  },
  {
    id: 'soil-moisture',
    label: 'Soil moisture & drought',
    shortLabel: 'Soil moisture',
    icon: <Droplets className="w-3.5 h-3.5" />,
    classification: 'Index',
    resolution: 'H3 res-4 (~1,770 km²) / res-5',
    units: '0–100 drought stress index',
    supportedOnGlobe: true,
    layerId: 'h3-drought',
    legendMetric: 'drought',
    note: 'Calibrated soil moisture (0–7 cm), SPI deficit, and ET₀ composite across Botswana H3 hexagons.',
    technical: {
      datasetId: 'polygon_risk (h3-res4 / h3-res5)',
      sourceLabel: 'GCDTP Water-Balance & Soil-Moisture Engine',
      licence: 'CC BY 4.0 / Internal Calibration',
      coverage: 'Botswana H3 grid (322 res-4 hexes)',
      entitlement: 'Active (SQLite persisted)',
    },
  },
  {
    id: 'heat-stress',
    label: 'Heat stress',
    shortLabel: 'Heat stress',
    icon: <ThermometerSun className="w-3.5 h-3.5" />,
    classification: 'Index',
    resolution: 'H3 res-4 / res-5',
    units: '°C Tmax anomaly vs 30-yr DOY',
    supportedOnGlobe: true,
    layerId: 'h3-heat-anomaly',
    legendMetric: 'heat',
    note: 'Daily maximum temperature departure relative to the 30-year day-of-year climatology baseline.',
    technical: {
      datasetId: 'polygon_risk + era5_baseline (1995–2024)',
      sourceLabel: 'GCDTP Thermal Stress Engine (ERA5 Baseline)',
      licence: 'CC BY 4.0 / Copernicus C3S',
      coverage: 'Botswana H3 grid',
      entitlement: 'Active (SQLite persisted)',
    },
  },
  {
    id: 'wind',
    label: 'Wind resource',
    shortLabel: 'Wind',
    icon: <Wind className="w-3.5 h-3.5" />,
    classification: 'Screening',
    resolution: '0.1° point extraction',
    units: 'm/s @ 10 m (monthly mean)',
    supportedOnGlobe: false,
    note: 'Gridded globe wind layer is not published yet. Point-level 10 m wind screening is active for every Botswana and SADC site inside Renewable Energy Intelligence.',
    technical: {
      datasetId: 'era5-land-monthly-v0 (u10/v10)',
      sourceLabel: 'GCDTP Point Reanalysis Extraction',
      licence: 'CC BY 4.0 / Copernicus C3S',
      coverage: 'Global point-level (Botswana & SADC)',
      entitlement: 'Active in Sector Intelligence (no grid tile)',
    },
  },
];

const DATA_MODES: Array<{ id: ClimateDataMode; label: string; badge: string }> = [
  { id: 'historical', label: 'Historical', badge: 'Observed / Reanalysis' },
  { id: 'forecast', label: 'Forecast', badge: '8-day outlook' },
  { id: 'projection', label: 'Projections', badge: 'CMIP6 SSPs' },
  { id: 'simulation', label: 'Simulation', badge: 'Hypothetical' },
];

export interface ClimateExplorerDrawerProps {
  onClose: () => void;
  globeScope: GlobeScope;
  onChangeGlobeScope: (scope: GlobeScope) => void;
  showSadcBoundary: boolean;
  onToggleSadcBoundary: () => void;
  activeLayers: string[];
  onSelectClimateVariable: (opts: {
    layerId?: string;
    destineMetric?: DestineGridMetric;
    enableChirps?: boolean;
    clearAllClimate?: boolean;
  }) => void;
  destineMetric: DestineGridMetric;
  onChangeDestineMetric: (m: DestineGridMetric) => void;
  destineGrid: DestineEra5GridPayload | null;
  destineGridLoading: boolean;
  destineGridError: string | null;
  onRefreshDestineGrid: () => void;
  showChirpsRainfall: boolean;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  hydroLoading: boolean;
  onRefreshHydro: () => void;
  overlayOpacity: number;
  onChangeOpacity: (alpha: number) => void;
  selectedAsset: TwinAsset | null;
  selectedDate: string | null;
  availableDates: string[];
  onChangeSelectedDate: (date: string) => void;
  activePresetId: SectorPresetId | null;
  onApplySectorPreset: (presetId: SectorPresetId) => void;
  onOpenSectorIntelligence: (sector: 'water' | 'energy' | 'agriculture' | 'mining') => void;
  onOpenSimulationLab: () => void;
}

export const ClimateExplorerDrawer: React.FC<ClimateExplorerDrawerProps> = ({
  onClose,
  globeScope,
  onChangeGlobeScope,
  showSadcBoundary,
  onToggleSadcBoundary,
  activeLayers,
  onSelectClimateVariable,
  destineMetric,
  onChangeDestineMetric,
  destineGrid,
  destineGridLoading,
  destineGridError,
  onRefreshDestineGrid,
  showChirpsRainfall,
  hydroStatus,
  hydroLoading,
  onRefreshHydro,
  overlayOpacity,
  onChangeOpacity,
  selectedAsset,
  selectedDate,
  availableDates,
  onChangeSelectedDate,
  activePresetId,
  onApplySectorPreset,
  onOpenSectorIntelligence,
  onOpenSimulationLab,
}) => {
  const [selectedVar, setSelectedVar] = useState<ClimateVariableId>('climate-anomalies');
  const [dataMode, setDataMode] = useState<ClimateDataMode>('historical');
  const [techOpen, setTechOpen] = useState(false);

  const regionalFocus = isRegionalAsset(selectedAsset);
  const activeVarDef = useMemo(
    () => VARIABLE_DEFS.find((v) => v.id === selectedVar) ?? VARIABLE_DEFS[0],
    [selectedVar]
  );

  const isDestineActive = activeLayers.includes('destine-era5-grid');
  const isRainAnomaly = isDestineActive && destineMetric === 'precipAnomaly';
  const effectiveLegendMetric: PolygonColorMetric | null = activeVarDef.chirps
    ? null
    : selectedVar === 'climate-anomalies' && isRainAnomaly
    ? 'precipAnomaly'
    : activeVarDef.legendMetric ?? null;

  const rampMeta = effectiveLegendMetric ? getPolygonRampMeta(effectiveLegendMetric) : null;
  const chirps = hydroStatus?.chirpsRamp;

  const statusNotice = useMemo(() => {
    if (activeVarDef.id === 'wind') {
      return {
        tone: 'amber' as const,
        text: 'No gridded wind tile is currently published. Open Renewable Energy Intelligence for verified 10 m reanalysis wind screening at any Botswana or SADC site.',
      };
    }
    if (regionalFocus && activeVarDef.supportedOnGlobe) {
      return {
        tone: 'amber' as const,
        text: `Regional site active (${selectedAsset?.name}). National Botswana grid layers do not cover ${selectedAsset?.country ?? 'outside Botswana'}. Point-level global reanalysis and projections remain available in Sector Intelligence.`,
      };
    }
    if (activeVarDef.chirps) {
      if (hydroLoading) return { tone: 'sky' as const, text: 'Retrieving latest rainfall pass...' };
      if (chirps?.status === 'unavailable') {
        return {
          tone: 'rose' as const,
          text: chirps.reason || 'Rainfall layer is currently unavailable. Map imagery remains unobstructed.',
        };
      }
      return null;
    }
    if (activeVarDef.destineMetric) {
      if (destineGridLoading) return { tone: 'sky' as const, text: 'Loading climate reanalysis grid...' };
      if (destineGridError) {
        const is429 = /429|rate limit/i.test(destineGridError);
        const is403 = /403|restricted|entitlement/i.test(destineGridError);
        return {
          tone: 'rose' as const,
          text: is429
            ? 'Upstream rate limit reached (HTTP 429). Retry shortly; satellite basemap remains unobstructed.'
            : is403
            ? 'Upstream dataset requires upgraded entitlement (HTTP 403). Basemap remains unobstructed.'
            : `${destineGridError} Basemap remains unobstructed.`,
        };
      }
    }
    return null;
  }, [activeVarDef, regionalFocus, selectedAsset, hydroLoading, chirps, destineGridLoading, destineGridError]);

  const handleActivateVariable = (def: VariableDefinition) => {
    setSelectedVar(def.id);
    if (!def.supportedOnGlobe) return;
    if (def.chirps) {
      onSelectClimateVariable({ enableChirps: true });
      return;
    }
    onSelectClimateVariable({
      layerId: def.layerId,
      destineMetric: def.destineMetric,
      enableChirps: false,
    });
  };

  const handleReset = () => {
    setSelectedVar('climate-anomalies');
    setDataMode('historical');
    onChangeOpacity(DEFAULT_CLIMATE_OVERLAY_OPACITY);
    onChangeGlobeScope('botswana');
    onSelectClimateVariable({
      layerId: 'destine-era5-grid',
      destineMetric: 'tempAnomaly',
      enableChirps: false,
    });
  };

  const handleRemoveClimateLayers = () => {
    onSelectClimateVariable({ clearAllClimate: true });
  };

  const anyClimateLayerOn =
    isDestineActive ||
    showChirpsRainfall ||
    activeLayers.includes('h3-drought') ||
    activeLayers.includes('h3-heat-anomaly');

  return (
    <div className="flex flex-col w-full h-full bg-[#040e1a]/98 border-r border-slate-800 overflow-hidden text-slate-200">
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ThermometerSun className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Climate Explorer
            </h2>
            <p className="text-xs text-slate-300 truncate">
              Single-variable climate overlays &amp; presets
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <SectionInfoButton guideId="layers" align="right" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Climate Explorer"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 text-xs">
        {/* Geographic Scope */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-slate-300 font-semibold flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-teal-400" />
              Geographic scope
            </span>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showSadcBoundary}
                onChange={onToggleSadcBoundary}
                className="accent-[#1B7F79] w-3.5 h-3.5 rounded cursor-pointer"
              />
              <span>SADC perimeter</span>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              id="scope-btn-botswana"
              type="button"
              onClick={() => onChangeGlobeScope('botswana')}
              className={`px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition ${
                globeScope === 'botswana'
                  ? 'bg-[#1B7F79]/25 border-[#1B7F79] text-teal-100'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              Botswana (default)
            </button>
            <button
              id="scope-btn-sadc"
              type="button"
              onClick={() => onChangeGlobeScope('sadc')}
              className={`px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition ${
                globeScope === 'sadc'
                  ? 'bg-sky-500/20 border-sky-400/70 text-sky-100'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              SADC (16 states)
            </button>
          </div>
        </section>

        {/* Sector Globe Presets */}
        <section className="space-y-2 pt-2 border-t border-slate-800/80">
          <div className="text-slate-300 font-semibold flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-amber-400" />
            Sector globe presets
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {SECTOR_GLOBE_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  id={`sector-preset-${preset.id}`}
                  type="button"
                  onClick={() => onApplySectorPreset(preset.id)}
                  className={`px-2.5 py-2 rounded-lg border text-left text-xs font-medium cursor-pointer transition ${
                    active
                      ? 'bg-[#1B7F79]/25 border-[#1B7F79] text-white'
                      : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                  }`}
                >
                  {preset.shortLabel}
                </button>
              );
            })}
          </div>
        </section>

        {/* Data Mode */}
        <section className="space-y-2 pt-2 border-t border-slate-800/80">
          <div className="text-slate-300 font-semibold">Temporal mode</div>
          <div className="grid grid-cols-2 gap-1.5">
            {DATA_MODES.map((m) => (
              <button
                key={m.id}
                id={`climate-mode-${m.id}`}
                type="button"
                onClick={() => setDataMode(m.id)}
                className={`px-2 py-1.5 rounded-lg border text-left cursor-pointer transition ${
                  dataMode === m.id
                    ? 'bg-slate-800 border-teal-400/70 text-white'
                    : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <div className="font-medium leading-tight">{m.label}</div>
                <div className="text-[11px] text-slate-400 leading-tight">{m.badge}</div>
              </button>
            ))}
          </div>
        </section>

        {dataMode === 'forecast' && (
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sky-200">Short-range forecast</span>
              <span className="font-mono text-[11px] text-sky-300">Forecast</span>
            </div>
            <p className="text-slate-300 leading-snug">
              8-day deterministic and 40-member ensemble forecasts are synced per asset. Select any site marker to inspect temperature, rainfall, and ET₀ curves.
            </p>
            <button
              type="button"
              onClick={() => onOpenSectorIntelligence('energy')}
              className="w-full py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sky-200 hover:text-white cursor-pointer"
            >
              Inspect site forecast &amp; spread
            </button>
          </div>
        )}

        {dataMode === 'projection' && (
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-indigo-200">Climate projections (CMIP6)</span>
              <span className="font-mono text-[11px] text-indigo-300">Projection</span>
            </div>
            <p className="text-slate-300 leading-snug">
              Coarse-grid (~78–185 km) SSP1-2.6, SSP2-4.5, SSP3-7.0, and SSP5-8.5 multi-model envelopes cover both Botswana and SADC regional assets. Not bias-adjusted to local stations.
            </p>
            <button
              type="button"
              onClick={() => onOpenSectorIntelligence('water')}
              className="w-full py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-indigo-200 hover:text-white cursor-pointer"
            >
              Open Climate Intelligence projections
            </button>
          </div>
        )}

        {dataMode === 'simulation' && (
          <div className="p-3 rounded-xl bg-slate-900/80 border border-amber-500/40 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-amber-200">Scenario stress testing</span>
              <span className="font-mono text-[11px] text-amber-300">Hypothetical</span>
            </div>
            <p className="text-slate-300 leading-snug">
              Run counterfactual drought, storm, or heatwave perturbations on the shared digital twin. Scenario outputs are clearly separated from live observations.
            </p>
            <button
              type="button"
              onClick={onOpenSimulationLab}
              className="w-full py-1.5 rounded-lg bg-amber-950/60 border border-amber-500/40 text-amber-100 hover:text-white cursor-pointer"
            >
              Open Simulation Lab
            </button>
          </div>
        )}

        {dataMode === 'historical' && (
          <>
            {/* Variable Selection (single active dataset per click) */}
            <section className="space-y-2 pt-2 border-t border-slate-800/80">
              <div className="text-slate-300 font-semibold">Variable</div>
              <div className="grid grid-cols-2 gap-1.5">
                {VARIABLE_DEFS.map((v) => {
                  const active = selectedVar === v.id;
                  return (
                    <button
                      key={v.id}
                      id={`climate-var-${v.id}`}
                      type="button"
                      onClick={() => handleActivateVariable(v)}
                      className={`px-2 py-2 rounded-lg border flex items-center gap-1.5 text-left cursor-pointer transition ${
                        active
                          ? 'bg-[#1B7F79]/25 border-[#1B7F79] text-white'
                          : 'bg-slate-900/75 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <span className={active ? 'text-teal-300' : 'text-slate-400'}>{v.icon}</span>
                      <span className="truncate font-medium">{v.shortLabel}</span>
                    </button>
                  );
                })}
              </div>

              {selectedVar === 'climate-anomalies' && (
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeDestineMetric('tempAnomaly');
                      onSelectClimateVariable({
                        layerId: 'destine-era5-grid',
                        destineMetric: 'tempAnomaly',
                        enableChirps: false,
                      });
                    }}
                    className={`py-1.5 rounded border text-xs cursor-pointer ${
                      destineMetric === 'tempAnomaly' && isDestineActive
                        ? 'bg-sky-600/35 border-sky-400/70 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    Temp Δ°C
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeDestineMetric('precipAnomaly');
                      onSelectClimateVariable({
                        layerId: 'destine-era5-grid',
                        destineMetric: 'precipAnomaly',
                        enableChirps: false,
                      });
                    }}
                    className={`py-1.5 rounded border text-xs cursor-pointer ${
                      destineMetric === 'precipAnomaly' && isDestineActive
                        ? 'bg-sky-600/35 border-sky-400/70 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    Rainfall Δ%
                  </button>
                </div>
              )}
            </section>

            {/* Non-blocking status notice */}
            {statusNotice && (
              <div
                className={`p-2.5 rounded-lg border text-xs leading-snug flex items-start gap-2 ${
                  statusNotice.tone === 'rose'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    : statusNotice.tone === 'sky'
                    ? 'bg-sky-950/40 border-sky-500/40 text-sky-200'
                    : 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusNotice.text}</span>
              </div>
            )}

            {/* Dynamic Legend & Metadata */}
            <section className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white truncate">{activeVarDef.label}</span>
                <span className="font-mono text-[11px] text-teal-300 shrink-0">
                  {activeVarDef.classification}
                </span>
              </div>

              {rampMeta && (
                <div className="space-y-1">
                  <div
                    className="h-2.5 w-full rounded border border-white/15"
                    style={{ background: rampMeta.gradientCss }}
                  />
                  <div className="flex justify-between font-mono text-[11px] text-slate-300 tabular-nums">
                    {rampMeta.stops.map((st) => (
                      <span key={st}>{st}</span>
                    ))}
                  </div>
                </div>
              )}

              {activeVarDef.chirps && (
                <div className="grid grid-cols-2 gap-1.5">
                  {CHIRPS_RAINFALL_RAMP.map((bin) => (
                    <div key={bin.label} className="flex items-center gap-1.5 text-[11px]">
                      <span
                        className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: bin.swatch }}
                      />
                      <span className="text-slate-200 truncate">{bin.label}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-800/80 text-[11px]">
                <div>
                  <span className="text-slate-400 block">Resolution</span>
                  <span className="font-mono text-slate-200">{activeVarDef.resolution}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Units</span>
                  <span className="font-mono text-slate-200">{activeVarDef.units}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 block">Latest observation</span>
                  <span className="font-mono text-slate-200">
                    {activeVarDef.chirps
                      ? chirps?.observationDate || 'Querying / on-demand'
                      : activeVarDef.destineMetric
                      ? destineGrid?.latestMonth || 'On-demand'
                      : selectedDate || availableDates[availableDates.length - 1] || 'Latest synced'}
                  </span>
                </div>
              </div>

              {activeVarDef.layerId?.startsWith('h3-') && availableDates.length > 0 && (
                <div className="space-y-1 pt-1">
                  <label htmlFor="climate-date-select" className="text-[11px] text-slate-400 block">
                    Observation date
                  </label>
                  <select
                    id="climate-date-select"
                    value={selectedDate || availableDates[availableDates.length - 1]}
                    onChange={(e) => onChangeSelectedDate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 cursor-pointer"
                  >
                    {availableDates.slice(-14).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p className="text-[11px] text-slate-300 leading-snug">{activeVarDef.note}</p>

              {/* Refresh button for active live layer */}
              {(activeVarDef.destineMetric || activeVarDef.chirps) && (
                <button
                  type="button"
                  onClick={activeVarDef.chirps ? onRefreshHydro : onRefreshDestineGrid}
                  disabled={activeVarDef.chirps ? hydroLoading : destineGridLoading}
                  className="w-full py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      (activeVarDef.chirps ? hydroLoading : destineGridLoading) ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Refresh active dataset</span>
                </button>
              )}

              {/* Expandable Technical Provenance */}
              <div className="pt-1.5 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setTechOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  <span>Technical details &amp; provenance</span>
                  {techOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {techOpen && (
                  <div className="mt-2 space-y-1 text-[11px] text-slate-300 bg-slate-950/70 rounded-lg p-2 border border-slate-800">
                    <div>
                      <span className="text-slate-400">Source:</span> {activeVarDef.technical.sourceLabel}
                    </div>
                    <div>
                      <span className="text-slate-400">Dataset:</span>{' '}
                      <span className="font-mono text-slate-200">{activeVarDef.technical.datasetId}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Coverage:</span> {activeVarDef.technical.coverage}
                    </div>
                    <div>
                      <span className="text-slate-400">Licence:</span> {activeVarDef.technical.licence}
                    </div>
                    <div>
                      <span className="text-slate-400">Access:</span> {activeVarDef.technical.entitlement}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {/* Opacity Control (Default 35%) */}
        <section className="space-y-1.5 pt-2 border-t border-slate-800/80">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">Overlay opacity</span>
            <span className="font-mono text-teal-300 tabular-nums">
              {Math.round(overlayOpacity * 100)}%
            </span>
          </div>
          <input
            id="climate-opacity-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={overlayOpacity}
            onChange={(e) => onChangeOpacity(parseFloat(e.target.value))}
            aria-label="Climate overlay opacity"
            className="w-full accent-[#1B7F79] h-1.5 bg-slate-800 rounded cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-slate-400">
            <span>0% (Clear)</span>
            <span>Default 35%</span>
            <span>100%</span>
          </div>
        </section>

        {/* Reset & Remove controls */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            id="climate-reset-btn"
            type="button"
            onClick={handleReset}
            className="py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
          <button
            id="climate-remove-layer-btn"
            type="button"
            onClick={handleRemoveClimateLayers}
            disabled={!anyClimateLayerOn}
            className="py-2 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 hover:bg-rose-900/60 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove layer</span>
          </button>
        </div>
      </div>
    </div>
  );
};
