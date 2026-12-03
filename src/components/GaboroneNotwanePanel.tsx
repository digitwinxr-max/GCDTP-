import React from 'react';
import {
  AlertTriangle,
  Droplets,
  MapPin,
  RefreshCw,
  Waves,
  X,
} from 'lucide-react';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_CATCHMENT_METADATA,
  NOTWANE_RIVER_METADATA,
  WOFS_OBSERVATIONS_LEGEND,
} from '../data/gaboroneNotwaneHydro';
import { GaboroneNotwaneHydroStatus } from '../types/gcdtp';

interface PointWeatherSummary {
  temperature_2m: number;
  relative_humidity_2m: number;
  wind_speed_10m: number;
}

interface GaboroneNotwanePanelProps {
  showHistoricalWaterExtent: boolean;
  onToggleHistoricalWaterExtent: () => void;
  showNotwaneRiverAndCatchment: boolean;
  onToggleNotwaneRiverAndCatchment: () => void;
  showWofsObservedWater: boolean;
  onToggleWofsObservedWater: () => void;
  wofsTileWarning: string | null;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  hydroLoading: boolean;
  hydroError: string | null;
  gaboroneWeather: PointWeatherSummary | null;
  gaboroneWeatherStatus: 'loading' | 'live' | 'fallback';
  onRefresh: () => void;
  onZoomDam: () => void;
  onZoomCatchment: () => void;
  onInspectInSentinel2: (aoiId: string) => void;
  onClose: () => void;
}

export const GaboroneNotwanePanel: React.FC<GaboroneNotwanePanelProps> = ({
  showHistoricalWaterExtent,
  onToggleHistoricalWaterExtent,
  showNotwaneRiverAndCatchment,
  onToggleNotwaneRiverAndCatchment,
  showWofsObservedWater,
  onToggleWofsObservedWater,
  wofsTileWarning,
  hydroStatus,
  hydroLoading,
  hydroError,
  gaboroneWeather,
  gaboroneWeatherStatus,
  onRefresh,
  onZoomDam,
  onZoomCatchment,
  onInspectInSentinel2,
  onClose,
}) => {
  const wofs = hydroStatus?.wofs;
  const renderableWofs = wofs?.renderableWmsScene;

  return (
    <div className="absolute top-3 left-9 z-20 w-84 max-w-[calc(100%-48px)] max-h-[calc(100%-64px)] overflow-y-auto bg-slate-950/95 backdrop-blur-md border border-sky-500/35 rounded-xl p-3 text-white flex flex-col gap-2.5 shadow-2xl font-mono">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-1.5">
          <Waves className="w-3.5 h-3.5 text-sky-400" />
          <div>
            <div className="text-[9.5px] font-bold text-sky-300 uppercase tracking-wider">
              Gaborone Dam — Notwane View
            </div>
            <div className="text-[8px] text-slate-400">
              Verified Hydro Geometry &amp; Honest Status
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={hydroLoading}
            className="p-1 rounded bg-slate-900 border border-slate-700 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
            title="Refresh WOfS & hydrology status"
          >
            <RefreshCw className={`w-3 h-3 ${hydroLoading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            title="Hide Gaborone Dam–Notwane panel"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Camera Zoom & S2 AOI Shortcuts */}
      <div className="grid grid-cols-2 gap-1.5 text-[8px]">
        <button
          type="button"
          onClick={onZoomDam}
          className="px-2 py-1 rounded bg-sky-950/60 border border-sky-500/35 text-sky-200 hover:bg-sky-900/70 flex items-center justify-center gap-1 cursor-pointer"
        >
          <MapPin className="w-2.5 h-2.5" />
          <span>Zoom Dam</span>
        </button>
        <button
          type="button"
          onClick={onZoomCatchment}
          className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center gap-1 cursor-pointer"
        >
          <MapPin className="w-2.5 h-2.5" />
          <span>Zoom Catchment</span>
        </button>
      </div>

      {/* Stage A: Dam & River Geometry */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-2 text-[8.5px]">
        <div className="text-[8px] font-bold uppercase text-slate-300 tracking-wider border-b border-white/5 pb-1">
          A. Mapped Hydrological Features
        </div>

        {/* DE Africa Historical Water Extent */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 cursor-pointer text-slate-100 font-bold">
              <input
                type="checkbox"
                checked={showHistoricalWaterExtent}
                onChange={onToggleHistoricalWaterExtent}
                className="accent-cyan-400 cursor-pointer"
              />
              <span>Historical water extent</span>
            </label>
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[7px] uppercase font-bold">
              Historical
            </span>
          </div>
          <div className="text-[8px] text-slate-400 leading-snug pl-5 space-y-0.5">
            <div>
              Source: <span className="text-slate-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.attribution}</span>
            </div>
            <div>
              UID: <span className="text-cyan-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.uid}</span> · wb_id:{' '}
              <span className="text-cyan-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.wbId}</span> · Extent:{' '}
              <span className="text-slate-200">~{DE_AFRICA_GABORONE_DAM_WATERBODY.areaKm2} km²</span>
            </div>
            <div className="text-amber-300/90 text-[7.5px]">
              Historical waterbody outline only — not current water area, dam capacity, official WUC shoreline, or flood extent.
            </div>
            <button
              type="button"
              onClick={() => onInspectInSentinel2('dea-wb-ked7m5wwuf')}
              className="mt-0.5 px-1.5 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/30 text-cyan-200 hover:bg-cyan-900/70 text-[7.5px] cursor-pointer"
            >
              Inspect Dam AOI in Sentinel-2 L2A
            </button>
          </div>
        </div>

        {/* HydroRIVERS + HydroBASINS */}
        <div className="space-y-1 pt-1.5 border-t border-white/5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 cursor-pointer text-slate-100 font-bold">
              <input
                type="checkbox"
                checked={showNotwaneRiverAndCatchment}
                onChange={onToggleNotwaneRiverAndCatchment}
                className="accent-sky-400 cursor-pointer"
              />
              <span>Notwane River &amp; Upstream Catchment</span>
            </label>
            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[7px] uppercase font-bold">
              Static
            </span>
          </div>
          <div className="text-[8px] text-slate-400 leading-snug pl-5 space-y-0.5">
            <div>
              River: <span className="text-slate-200">HydroRIVERS MAIN_RIV {NOTWANE_RIVER_METADATA.mainRiv}</span> ({NOTWANE_RIVER_METADATA.reachCount} reaches, {NOTWANE_RIVER_METADATA.totalLengthKm} km)
            </div>
            <div>
              Catchment: <span className="text-slate-200">HydroBASINS L7</span> (HYBAS_ID 1071580810, 1071585930, 1071585980 · {NOTWANE_CATCHMENT_METADATA.totalAreaKm2} km²)
            </div>
            <div>Attribution: {NOTWANE_CATCHMENT_METADATA.attribution}</div>
            <button
              type="button"
              onClick={() => onInspectInSentinel2('hydrosheds-notwane-catchment')}
              className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 hover:text-white text-[7.5px] cursor-pointer"
            >
              Inspect Catchment AOI in Sentinel-2 L2A
            </button>
          </div>
        </div>
      </div>

      {/* Stage B: Observed Surface Water (DE Africa WOfS) */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1.5 text-[8.5px]">
        <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-1">
          <span className="text-[8px] font-bold uppercase text-blue-300 tracking-wider flex items-center gap-1">
            <Droplets className="w-3 h-3 text-blue-400" />
            <span>B. Observed Surface Water (WOfS)</span>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/35 text-blue-300 text-[7px] uppercase font-bold">
            Live OWS
          </span>
        </div>

        <label className="flex items-center gap-1.5 cursor-pointer text-slate-100 font-bold">
          <input
            type="checkbox"
            checked={showWofsObservedWater}
            onChange={onToggleWofsObservedWater}
            disabled={!renderableWofs}
            className="accent-blue-400 cursor-pointer disabled:opacity-50"
          />
          <span>Show WOfS wofs_ls over Dam AOI</span>
        </label>

        {hydroLoading && (
          <div className="text-[8px] text-sky-300">
            Querying DE Africa STAC &amp; OWS WMS for latest wofs_ls pass...
          </div>
        )}

        {hydroError && (
          <div className="p-1.5 rounded bg-rose-950/40 border border-rose-500/40 text-rose-200 text-[8px] flex items-start gap-1">
            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
            <span>{hydroError}</span>
          </div>
        )}

        {wofs && !hydroLoading && (
          <div className="space-y-1 text-[8px] text-slate-300">
            <div>{wofs.message}</div>
            {renderableWofs && (
              <div className="bg-slate-950/70 border border-slate-800 rounded p-1.5 space-y-0.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">WMS Observation Date:</span>
                  <span className="text-blue-200 font-bold">{renderableWofs.date}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Platform / Cloud:</span>
                  <span>
                    {renderableWofs.platform} · {renderableWofs.cloudCover}%
                  </span>
                </div>
                <div className="text-slate-400 break-all">
                  Scene: <span className="text-slate-200">{renderableWofs.title}</span>
                </div>
              </div>
            )}
            {wofs.wmsTimeLagNote && (
              <div className="text-[7.5px] text-amber-300/90 leading-snug">
                {wofs.wmsTimeLagNote}
              </div>
            )}
            {wofsTileWarning && (
              <div className="text-[7.5px] text-amber-300 flex items-start gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                <span>{wofsTileWarning}</span>
              </div>
            )}
          </div>
        )}

        {/* WOfS Legend */}
        <div className="pt-1 border-t border-white/5 space-y-1">
          <div className="text-[7.5px] uppercase text-slate-400 font-bold">
            WOfS Legend (Clipped to Historical Dam Extent)
          </div>
          <div className="grid grid-cols-2 gap-1 text-[7.5px]">
            {WOFS_OBSERVATIONS_LEGEND.map((item) => (
              <div key={item.label} className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm border border-white/20 shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span className="text-slate-300 truncate" title={item.note}>
                  {item.label}
                </span>
              </div>
            ))}
          </div>
          <div className="text-[7px] text-slate-400">
            Observed surface water on satellite overpass date only — not a flood forecast.
          </div>
        </div>
      </div>

      {/* Stage B & C: Rainfall, Point Weather, Flood Forecast & Exposure */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1.5 text-[8px]">
        <div className="text-[8px] font-bold uppercase text-slate-300 tracking-wider border-b border-white/5 pb-1">
          C. Climate, Flood Forecast &amp; Exposure
        </div>

        {/* Open-Meteo Point Context */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Open-Meteo Point Forecast</div>
            <div className="text-slate-400">
              {gaboroneWeather
                ? `Gaborone node (-24.65, 25.91): ${gaboroneWeather.temperature_2m}°C · RH ${gaboroneWeather.relative_humidity_2m}% · Wind ${gaboroneWeather.wind_speed_10m} km/h`
                : 'Loading Gaborone point weather...'}
            </div>
            <div className="text-[7px] text-slate-500">
              Point weather context only — not painted across catchment or used as flood risk.
            </div>
          </div>
          <span
            className={`px-1.5 py-0.5 rounded text-[7px] uppercase font-bold shrink-0 ${
              gaboroneWeatherStatus === 'live'
                ? 'bg-teal-500/20 text-teal-300 border border-teal-500/35'
                : 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
            }`}
          >
            {gaboroneWeatherStatus === 'live' ? 'Live' : 'Fallback'}
          </span>
        </div>

        {/* RAMP / CHIRPS */}
        <div className="pt-1 border-t border-white/5 flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">RAMP / CHIRPS Rainfall</div>
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.chirpsRamp.reason ||
                'Checking direct programmatic rainfall feed availability...'}
            </div>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300 text-[7px] uppercase font-bold shrink-0">
            Unavailable
          </span>
        </div>

        {/* Google Flood Forecasting API */}
        <div className="pt-1 border-t border-white/5 flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Flood Forecast</div>
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.floodForecast.reason ||
                'Optional Google Flood Forecasting API check pending...'}
            </div>
          </div>
          <span
            className={`px-1.5 py-0.5 rounded text-[7px] uppercase font-bold shrink-0 ${
              hydroStatus?.floodForecast.status === 'ok'
                ? 'bg-emerald-500/20 border border-emerald-500/35 text-emerald-300'
                : 'bg-rose-950/60 border border-rose-500/35 text-rose-300'
            }`}
          >
            {hydroStatus?.floodForecast.badge || 'Forecast unavailable'}
          </span>
        </div>

        {/* Adjacent-Area Exposure */}
        <div className="pt-1 border-t border-white/5 flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Adjacent-Area Exposure</div>
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.exposure.reason ||
                'Requires both a verified observed/forecast flood polygon and an attributed exposure dataset.'}
            </div>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[7px] uppercase font-bold shrink-0">
            Not yet assessed
          </span>
        </div>
      </div>
    </div>
  );
};
