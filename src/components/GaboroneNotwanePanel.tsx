import React from 'react';
import {
  AlertTriangle,
  Building2,
  Droplets,
  ExternalLink,
  MapPin,
  RefreshCw,
  Waves,
  X,
} from 'lucide-react';
import { CHIRPS_PRELIM_SPEC, CHIRPS_RAINFALL_RAMP } from '../data/chirpsConfig';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_CATCHMENT_METADATA,
  NOTWANE_RIVER_METADATA,
  WOFS_OBSERVATIONS_LEGEND,
} from '../data/gaboroneNotwaneHydro';
import {
  GaboroneNotwaneHydroStatus,
  OsmContextResponse,
  OsmContextStatus,
  WofsAoiId,
} from '../types/gcdtp';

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
  wofsAoiId: WofsAoiId;
  onSelectWofsAoi: (aoiId: WofsAoiId) => void;
  showWofsObservedWater: boolean;
  onToggleWofsObservedWater: () => void;
  showChirpsRainfall: boolean;
  onToggleChirpsRainfall: () => void;
  wofsTileWarning: string | null;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  hydroLoading: boolean;
  hydroError: string | null;
  gaboroneWeather: PointWeatherSummary | null;
  gaboroneWeatherStatus: 'loading' | 'live' | 'fallback';
  onRefresh: () => void;
  onZoomDam: () => void;
  onZoomCatchment: () => void;
  onZoomWofsAoi: (aoiId: WofsAoiId) => void;
  onInspectInSentinel2: (aoiId: string) => void;
  showOsmContext: boolean;
  osmStatus: OsmContextStatus;
  osmData: OsmContextResponse | null;
  osmMessage: string | null;
  onFetchOsmContext: () => void;
  onClearOsmContext: () => void;
  onClose: () => void;
}

export const GaboroneNotwanePanel: React.FC<GaboroneNotwanePanelProps> = ({
  showHistoricalWaterExtent,
  onToggleHistoricalWaterExtent,
  showNotwaneRiverAndCatchment,
  onToggleNotwaneRiverAndCatchment,
  wofsAoiId,
  onSelectWofsAoi,
  showWofsObservedWater,
  onToggleWofsObservedWater,
  showChirpsRainfall,
  onToggleChirpsRainfall,
  wofsTileWarning,
  hydroStatus,
  hydroLoading,
  hydroError,
  gaboroneWeather,
  gaboroneWeatherStatus,
  onRefresh,
  onZoomDam,
  onZoomCatchment,
  onZoomWofsAoi,
  onInspectInSentinel2,
  showOsmContext,
  osmStatus,
  osmData,
  osmMessage,
  onFetchOsmContext,
  onClearOsmContext,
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

      {/* Camera Zoom Shortcuts */}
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
              Source:{' '}
              <span className="text-slate-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.attribution}</span>
            </div>
            <div>
              UID: <span className="text-cyan-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.uid}</span> ·
              wb_id: <span className="text-cyan-200">{DE_AFRICA_GABORONE_DAM_WATERBODY.wbId}</span>{' '}
              · Extent:{' '}
              <span className="text-slate-200">~{DE_AFRICA_GABORONE_DAM_WATERBODY.areaKm2} km²</span>
            </div>
            <div className="text-amber-300/90 text-[7.5px]">
              Historical waterbody outline only — not current water area, dam capacity, official WUC
              shoreline, or flood extent.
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
              River:{' '}
              <span className="text-slate-200">
                HydroRIVERS MAIN_RIV {NOTWANE_RIVER_METADATA.mainRiv}
              </span>{' '}
              ({NOTWANE_RIVER_METADATA.reachCount} reaches, {NOTWANE_RIVER_METADATA.totalLengthKm}{' '}
              km)
            </div>
            <div>
              Catchment: <span className="text-slate-200">HydroBASINS L7</span> (HYBAS_ID 1071580810,
              1071585930, 1071585980 · {NOTWANE_CATCHMENT_METADATA.totalAreaKm2} km²)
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
            <span>B. Observed Surface Water</span>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/35 text-blue-300 text-[7px] uppercase font-bold">
            DE Africa WOfS
          </span>
        </div>

        <div className="space-y-1 text-[8px]">
          <label
            htmlFor="wofs-aoi-select"
            className="text-slate-400 uppercase font-bold block text-[7.5px]"
          >
            Observed Surface Water Clipping AOI
          </label>
          <div className="flex items-center gap-1">
            <select
              id="wofs-aoi-select"
              value={wofsAoiId}
              onChange={(e) => {
                const next = e.target.value as WofsAoiId;
                onSelectWofsAoi(next);
                onZoomWofsAoi(next);
              }}
              className="flex-1 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[8px] text-slate-100 focus:outline-none focus:border-blue-400 cursor-pointer"
            >
              <option value="dea-wb-ked7m5wwuf">
                Gaborone Dam — Historical Extent (~18.43 km²)
              </option>
              <option value="hydrosheds-notwane-catchment">
                Notwane Upstream Catchment (HydroBASINS L7 · 5,197.3 km²)
              </option>
            </select>
            <button
              type="button"
              onClick={() => onZoomWofsAoi(wofsAoiId)}
              className="px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
              title="Zoom to selected WOfS AOI"
            >
              <MapPin className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>

        <label className="flex items-center gap-1.5 cursor-pointer text-slate-100 font-bold">
          <input
            type="checkbox"
            checked={showWofsObservedWater}
            onChange={onToggleWofsObservedWater}
            disabled={!renderableWofs}
            className="accent-blue-400 cursor-pointer disabled:opacity-50"
          />
          <span>Show Observed surface water (polygon-clipped)</span>
        </label>

        {hydroLoading && (
          <div className="text-[8px] text-sky-300">
            Querying DE Africa STAC &amp; OWS WMS for wofs_ls...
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
                  <span className="text-slate-400">Source:</span>
                  <span className="text-slate-200">DE Africa {renderableWofs.collection}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Observation Date:</span>
                  <span className="text-blue-200 font-bold">{renderableWofs.date}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Platform / Cloud:</span>
                  <span>
                    {renderableWofs.platform} · {renderableWofs.cloudCover}%
                  </span>
                </div>
                {typeof renderableWofs.aoiCoveragePct === 'number' && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">Scene BBox Overlap:</span>
                    <span>{renderableWofs.aoiCoveragePct}%</span>
                  </div>
                )}
                <div className="text-slate-400 break-all">
                  Scene ID: <span className="text-slate-200">{renderableWofs.title}</span>{' '}
                  <span className="text-slate-500">({renderableWofs.id})</span>
                </div>
              </div>
            )}
            {wofs.coverageNote && (
              <div className="text-[7.5px] text-sky-300/90 leading-snug">{wofs.coverageNote}</div>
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

        <div className="pt-1 border-t border-white/5 space-y-1">
          <div className="text-[7.5px] uppercase text-slate-400 font-bold">
            Observed Surface Water Legend (Polygon Clipped)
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
          <div className="text-[7px] text-amber-300/90 leading-snug">
            Observed surface water only — does not detect flooding beyond normal water or forecast
            flooding; a WOfS wet classification alone does not establish a flood.
          </div>
        </div>
      </div>

      {/* Local Infrastructure Context (Bounded On-Demand OpenStreetMap) */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1.5 text-[8.5px]">
        <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-1">
          <span className="text-[8px] font-bold uppercase text-amber-300 tracking-wider flex items-center gap-1">
            <Building2 className="w-3 h-3 text-amber-400" />
            <span>C. Local OSM Context (On-Demand)</span>
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[7px] uppercase font-bold ${
              osmStatus === 'throttled' || osmStatus === 'timeout' || osmStatus === 'error'
                ? 'bg-rose-950/60 border border-rose-500/40 text-rose-300'
                : osmStatus === 'empty'
                ? 'bg-slate-800 border border-slate-700 text-slate-300'
                : osmStatus === 'ok' && osmData?.cached
                ? 'bg-sky-500/15 border border-sky-500/35 text-sky-300'
                : osmStatus === 'ok'
                ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-300'
                : 'bg-amber-500/15 border border-amber-500/35 text-amber-300'
            }`}
          >
            {osmStatus === 'loading'
              ? 'Querying'
              : osmStatus === 'throttled'
              ? 'Rate Limited (429)'
              : osmStatus === 'timeout'
              ? 'Timed Out'
              : osmStatus === 'error'
              ? 'Unavailable'
              : osmStatus === 'empty'
              ? 'Empty (0)'
              : osmStatus === 'ok' && osmData?.cached
              ? 'Cached · Context'
              : osmStatus === 'ok'
              ? 'Context Loaded'
              : 'Context Only'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[8px]">
          <button
            type="button"
            onClick={onFetchOsmContext}
            disabled={osmStatus === 'loading'}
            className="flex-1 px-2 py-1 rounded bg-amber-950/60 border border-amber-500/40 text-amber-200 hover:bg-amber-900/70 font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1"
          >
            <RefreshCw className={`w-2.5 h-2.5 ${osmStatus === 'loading' ? 'animate-spin' : ''}`} />
            <span>
              {osmStatus === 'loading'
                ? 'Querying Bounded View...'
                : showOsmContext && osmData?.status === 'ok'
                ? 'Refresh Local OSM View'
                : 'Query Local OSM Context'}
            </span>
          </button>
          {(showOsmContext || osmStatus !== 'idle') && (
            <button
              type="button"
              onClick={onClearOsmContext}
              className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        <div className="text-[7.5px] text-slate-400 leading-snug">
          Queries a bounded local window (&le;41 km², capped at 80 roads / 100 building center
          points / 40 facilities) inside the approved Gaborone–Notwane area — never the full 5,197
          km² catchment. Buildings are shown at mapped center points, not surveyed footprints.
        </div>

        {(osmStatus === 'throttled' || osmStatus === 'timeout' || osmStatus === 'error') && (
          <div className="p-1.5 rounded bg-rose-950/40 border border-rose-500/40 text-rose-200 text-[8px] space-y-1">
            <div className="flex items-start gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
              <span>{osmMessage}</span>
            </div>
            {osmData?.retrievedAt && (
              <div className="text-[7px] text-rose-200/80 pl-4">
                Attempted:{' '}
                {new Date(osmData.retrievedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC ·{' '}
                <a
                  href={osmData.licenseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline text-rose-100"
                >
                  {osmData.attribution} ({osmData.licenseName})
                </a>
              </div>
            )}
          </div>
        )}

        {osmStatus === 'empty' && osmMessage && (
          <div className="p-1.5 rounded bg-slate-950/80 border border-slate-700 text-slate-300 text-[8px]">
            {osmMessage}
          </div>
        )}

        {osmData && (osmStatus === 'ok' || osmStatus === 'empty') && (
          <div className="bg-slate-950/70 border border-slate-800 rounded p-1.5 space-y-1 text-[8px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Bounded Area:</span>
              <span className="text-slate-200 font-bold">
                {osmData.queriedAreaKm2} km² {osmData.cached ? '· Cached' : ''}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Retrieved:</span>
              <span className="text-slate-300">
                {new Date(osmData.retrievedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC
              </span>
            </div>
            {osmData.endpointHost && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Overpass Host:</span>
                <span className="text-slate-300">
                  {osmData.endpointHost}
                  {osmData.failoverUsed ? ' (failover)' : ''}
                </span>
              </div>
            )}
            <div className="grid grid-cols-3 gap-1 pt-1 border-t border-white/5 text-center">
              <div className="bg-slate-900 rounded p-1">
                <div className="text-amber-300 font-bold">{osmData.counts.roads}</div>
                <div className="text-[7px] text-slate-400">Roads (ctx)</div>
              </div>
              <div className="bg-slate-900 rounded p-1">
                <div className="text-slate-200 font-bold">{osmData.counts.buildings}</div>
                <div className="text-[7px] text-slate-400">Bldg centers (ctx)</div>
              </div>
              <div className="bg-slate-900 rounded p-1">
                <div className="text-emerald-300 font-bold">{osmData.counts.facilities}</div>
                <div className="text-[7px] text-slate-400">Facilities (ctx)</div>
              </div>
            </div>
            {osmData.clampedToApprovedArea && (
              <div className="text-[7.5px] text-sky-300/90 leading-snug">
                Requested window extended outside the approved Gaborone–Notwane bounds and was
                clamped inside the corridor.
              </div>
            )}
            {osmData.clampedToLocalWindow && (
              <div className="text-[7.5px] text-sky-300/90 leading-snug">
                View zoomed out — clamped automatically to a &le;41 km² local window inside
                Gaborone–Notwane.
              </div>
            )}
            {osmData.truncated && (
              <div className="text-[7.5px] text-amber-300/90 leading-snug">
                Result count capped at per-category safety limits (80 roads / 100 building centers /
                40 facilities).
              </div>
            )}
            <div className="text-[7px] text-slate-400 pt-0.5 border-t border-white/5 leading-snug">
              Map context only — buildings are shown at mapped center points, not surveyed
              footprints; not affected roads, buildings, or people. Feature completeness varies.{' '}
              <a
                href={osmData.licenseUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sky-300 underline inline-flex items-center gap-0.5"
              >
                <span>
                  {osmData.attribution} ({osmData.licenseName})
                </span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          </div>
        )}

        {!osmData && osmStatus === 'idle' && (
          <div className="text-[7px] text-slate-500">
            Attribution when loaded:{' '}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="text-slate-400 underline"
            >
              &copy; OpenStreetMap contributors (ODbL)
            </a>
            . Feature completeness varies.
          </div>
        )}
      </div>

      {/* Stage D: Climate, Flood Forecast & Exposure */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 space-y-1.5 text-[8px]">
        <div className="text-[8px] font-bold uppercase text-slate-300 tracking-wider border-b border-white/5 pb-1">
          D. Climate, Flood Forecast &amp; Exposure
        </div>

        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Open-Meteo Point Forecast</div>
            <div className="text-slate-400">
              {gaboroneWeather
                ? `Gaborone node (-24.65, 25.91): ${gaboroneWeather.temperature_2m}°C · RH ${gaboroneWeather.relative_humidity_2m}% · Wind ${gaboroneWeather.wind_speed_10m} km/h`
                : 'Loading Gaborone point weather...'}
            </div>
            <div className="text-[7px] text-slate-500">
              Point weather context only — not catchment rainfall or flood risk.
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

        <div className="pt-1.5 border-t border-white/5 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-slate-200 font-bold">
                CHIRPS Preliminary Satellite Rainfall (Catchment)
              </div>
              <div className="text-[7px] text-slate-400">
                {hydroStatus?.chirpsRamp.source || CHIRPS_PRELIM_SPEC.source} ·{' '}
                {hydroStatus?.chirpsRamp.resolution || CHIRPS_PRELIM_SPEC.resolution}
              </div>
            </div>
            <span
              className={`px-1.5 py-0.5 rounded text-[7px] uppercase font-bold shrink-0 ${
                hydroStatus?.chirpsRamp.status === 'ok'
                  ? 'bg-sky-500/20 border border-sky-500/35 text-sky-300'
                  : hydroStatus?.chirpsRamp.status === 'stale'
                  ? 'bg-amber-500/20 border border-amber-500/35 text-amber-300'
                  : 'bg-slate-800 border border-slate-700 text-amber-300'
              }`}
            >
              {hydroStatus?.chirpsRamp.status === 'ok'
                ? hydroStatus.chirpsRamp.cached
                  ? 'Prelim · Cached'
                  : 'Preliminary'
                : hydroStatus?.chirpsRamp.status === 'stale'
                ? 'Prelim · Stale'
                : 'Unavailable'}
            </span>
          </div>

          {hydroStatus?.chirpsRamp && hydroStatus.chirpsRamp.status !== 'unavailable' ? (
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 cursor-pointer text-slate-100 font-bold">
                <input
                  type="checkbox"
                  checked={showChirpsRainfall}
                  onChange={onToggleChirpsRainfall}
                  className="accent-sky-400 cursor-pointer"
                />
                <span>Show CHIRPS prelim rainfall over catchment (mm/day)</span>
              </label>

              <div className="bg-slate-950/70 border border-slate-800 rounded p-1.5 space-y-0.5 text-[7.5px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Data Date:</span>
                  <span className="text-sky-200 font-bold">
                    {hydroStatus.chirpsRamp.observationDate}
                    {typeof hydroStatus.chirpsRamp.ageDays === 'number'
                      ? ` (${hydroStatus.chirpsRamp.ageDays}d old)`
                      : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Retrieved:</span>
                  <span className="text-slate-300">
                    {new Date(hydroStatus.chirpsRamp.retrievedAt)
                      .toISOString()
                      .replace('T', ' ')
                      .slice(0, 16)}{' '}
                    UTC
                  </span>
                </div>
                {hydroStatus.chirpsRamp.summary && (
                  <>
                    <div className="grid grid-cols-3 gap-1 pt-1 border-t border-white/5 text-center">
                      <div className="bg-slate-900 rounded p-1">
                        <div className="text-sky-300 font-bold">
                          {hydroStatus.chirpsRamp.summary.meanMm}
                        </div>
                        <div className="text-[6.5px] text-slate-400">Mean mm/d</div>
                      </div>
                      <div className="bg-slate-900 rounded p-1">
                        <div className="text-blue-300 font-bold">
                          {hydroStatus.chirpsRamp.summary.maxMm}
                        </div>
                        <div className="text-[6.5px] text-slate-400">Max mm/d</div>
                      </div>
                      <div className="bg-slate-900 rounded p-1">
                        <div className="text-slate-200 font-bold">
                          {hydroStatus.chirpsRamp.summary.validCells}
                        </div>
                        <div className="text-[6.5px] text-slate-400">Polygon cells</div>
                      </div>
                    </div>
                    <div className="text-[7px] text-slate-400 pt-0.5">
                      {hydroStatus.chirpsRamp.aggregationMethod}
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-0.5">
                <div className="text-[7px] uppercase text-slate-400 font-bold">
                  CHIRPS Prelim Legend (mm/day · Polygon Clipped)
                </div>
                <div className="grid grid-cols-3 gap-1 text-[7px]">
                  {CHIRPS_RAINFALL_RAMP.map((bin) => (
                    <div key={bin.label} className="flex items-center gap-1">
                      <span
                        className="w-2.5 h-2.5 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: bin.swatch }}
                      />
                      <span className="text-slate-300 truncate">{bin.label}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="text-[7px] text-amber-300/90 leading-snug">
                {hydroStatus.chirpsRamp.methodologyNote}
              </div>
            </div>
          ) : (
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.chirpsRamp.reason ||
                'Loading CHIRPS v3 preliminary satellite rainfall over Notwane catchment...'}
            </div>
          )}
        </div>

        <div className="pt-1 border-t border-white/5 flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Flood Forecast</div>
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.floodForecast.reason ||
                'Google Flood Forecasting API not configured.'}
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

        <div className="pt-1 border-t border-white/5 flex items-start justify-between gap-2">
          <div>
            <div className="text-slate-200 font-bold">Adjacent-Area Exposure</div>
            <div className="text-slate-400 leading-snug">
              {hydroStatus?.exposure.reason ||
                'Requires both a verified observed/forecast flood polygon and a suitable exposure method.'}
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
