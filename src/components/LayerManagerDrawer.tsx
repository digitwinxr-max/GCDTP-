import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Compass,
  ExternalLink,
  Flame,
  Layers,
  MapPin,
  RefreshCw,
  Satellite,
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
  formatNdviRangeLabel,
  getNdviLegendGradientCss,
  SENTINEL2_NDVI_SPEC,
} from '../data/sentinel2Config';
import { formatFireProductLabel } from '../globe/fires';
import {
  AoiBoundaryRecord,
  DataSourceStatus,
  DestineEra5GridPayload,
  DestineGridMetric,
  FireConfidenceFilter,
  FireHotspotFilterState,
  FirePeriodFilter,
  GaboroneNotwaneHydroStatus,
  OsmContextResponse,
  OsmContextStatus,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
  WofsAoiId,
} from '../types/gcdtp';
import { FIRMS_WMS_LAYER_OPTIONS } from '../globe/fires';
import { SectionInfoButton } from './SectionInfoButton';

type AccordionKey =
  | 'polygons'
  | 'fires'
  | 'eo'
  | 'water'
  | 'weather'
  | 'infrastructure';

export interface DbWeatherStationSummary {
  assetId: string;
  label: string;
  date: string;
  tempMaxC: number | null;
  tempMinC: number | null;
  precipMm: number | null;
  windMaxKmh: number | null;
  source: string;
  fetchedAt: string;
}

export interface DbWeatherNodesPayload {
  gaborone: DbWeatherStationSummary;
  maun: DbWeatherStationSummary;
  kasane: DbWeatherStationSummary;
  date: string;
  source: string;
  fetchedAt: string;
}

export interface LayerManagerDrawerProps {
  onClose: () => void;
  onZoomDam: () => void;
  onZoomCatchment: () => void;
  showRealS2: boolean;
  onToggleRealS2: () => void;
  verifiedAois: AoiBoundaryRecord[];
  selectedAoi: AoiBoundaryRecord | null;
  onSelectAoi: (aoiId: string) => void;
  unconfiguredAois: AoiBoundaryRecord[];
  s2Mode: Sentinel2Mode;
  onChangeS2Mode: (mode: Sentinel2Mode) => void;
  s2Status: StacSearchStatus;
  s2StatusMessage: string | null;
  s2Scene: Sentinel2SceneMetadata | null;
  s2TileWarning: string | null;
  onRefreshStac: () => void;
  onZoomS2Aoi: () => void;
  overlayOpacity: number;
  onChangeOpacity: (alpha: number) => void;
  showHistoricalWaterExtent: boolean;
  onToggleHistoricalWaterExtent: () => void;
  showNotwaneRiverAndCatchment: boolean;
  onToggleNotwaneRiverAndCatchment: () => void;
  wofsAoiId: WofsAoiId;
  onSelectWofsAoi: (aoiId: WofsAoiId) => void;
  onZoomWofsAoi: (aoiId: WofsAoiId) => void;
  showWofsObservedWater: boolean;
  onToggleWofsObservedWater: () => void;
  showChirpsRainfall: boolean;
  onToggleChirpsRainfall: () => void;
  wofsTileWarning: string | null;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  hydroLoading: boolean;
  hydroError: string | null;
  onRefreshHydro: () => void;
  onInspectInSentinel2: (aoiId: string) => void;
  showWeatherNodes: boolean;
  onToggleWeatherNodes: () => void;
  weatherNodes: DbWeatherNodesPayload | null;
  weatherStatus: 'loading' | 'synced' | 'unavailable';
  showOsmContext: boolean;
  osmStatus: OsmContextStatus;
  osmData: OsmContextResponse | null;
  osmMessage: string | null;
  onFetchOsmContext: () => void;
  onClearOsmContext: () => void;
  activeLayers: string[];
  onToggleLayer: (layerId: string) => void;
  extrudePolygons: boolean;
  onToggleExtrudePolygons: () => void;
  activeH3Resolution: 4 | 5;
  polygonCountLoaded: number;
  showFires: boolean;
  onToggleFires: () => void;
  fireFilters: FireHotspotFilterState;
  onChangeFireFilters: (next: FireHotspotFilterState) => void;
  fireVisibleCount: number;
  fireTotalCount: number;
  fireAvailableSources: string[];
  fireConnectorStatus: DataSourceStatus | null;
  fireLastSyncAt: string | null;
  fireLastError: string | null;
  fireRefreshing: boolean;
  fireNotice: string | null;
  onRefreshFirms: () => void;
  onZoomFires: () => void;
  showFirmsWms: boolean;
  onToggleFirmsWms: () => void;
  firmsWmsLayer: string;
  onChangeFirmsWmsLayer: (layerId: string) => void;
  firmsWmsWarning: string | null;
  destineMetric?: DestineGridMetric;
  onChangeDestineMetric?: (m: DestineGridMetric) => void;
  destineGrid?: DestineEra5GridPayload | null;
  destineGridLoading?: boolean;
  destineGridError?: string | null;
  onRefreshDestineGrid?: () => void;
}

export const DB_POLYGON_LAYERS = [
  { id: 'destine-era5-grid', name: 'Climate & Atmospheric Heatmap', badge: 'Reanalysis' },
  { id: 'h3-drought', name: 'H3 Drought Hex Grid', badge: 'DB · H3' },
  { id: 'catchments-flood', name: 'Catchments Flash-Flood & Inflow', badge: 'HydroBASINS L7' },
  { id: 'rivers-hydrorivers', name: 'HydroRIVERS Stream Network', badge: '3,000 reaches' },
  { id: 'h3-heat-anomaly', name: 'ERA5 Heat Anomaly (°C)', badge: 'Diverging 3D' },
  { id: 'adm1-choropleth', name: 'ADM1 District Choropleth', badge: '10 Districts' },
  { id: 'asset-footprints', name: 'Asset Polygon Footprints', badge: 'OSM / Reservoir' },
];

export const LayerManagerDrawer: React.FC<LayerManagerDrawerProps> = ({
  onClose,
  onZoomDam,
  onZoomCatchment,
  showRealS2,
  onToggleRealS2,
  verifiedAois,
  selectedAoi,
  onSelectAoi,
  unconfiguredAois,
  s2Mode,
  onChangeS2Mode,
  s2Status,
  s2StatusMessage,
  s2Scene,
  s2TileWarning,
  onRefreshStac,
  onZoomS2Aoi,
  overlayOpacity,
  onChangeOpacity,
  showHistoricalWaterExtent,
  onToggleHistoricalWaterExtent,
  showNotwaneRiverAndCatchment,
  onToggleNotwaneRiverAndCatchment,
  wofsAoiId,
  onSelectWofsAoi,
  onZoomWofsAoi,
  showWofsObservedWater,
  onToggleWofsObservedWater,
  showChirpsRainfall,
  onToggleChirpsRainfall,
  wofsTileWarning,
  hydroStatus,
  hydroLoading,
  hydroError,
  onRefreshHydro,
  onInspectInSentinel2,
  showWeatherNodes,
  onToggleWeatherNodes,
  weatherNodes,
  weatherStatus,
  showOsmContext,
  osmStatus,
  osmData,
  osmMessage,
  onFetchOsmContext,
  onClearOsmContext,
  activeLayers,
  onToggleLayer,
  extrudePolygons,
  onToggleExtrudePolygons,
  activeH3Resolution,
  polygonCountLoaded,
  showFires,
  onToggleFires,
  fireFilters,
  onChangeFireFilters,
  fireVisibleCount,
  fireTotalCount,
  fireAvailableSources,
  fireConnectorStatus,
  fireLastSyncAt,
  fireLastError,
  fireRefreshing,
  fireNotice,
  onRefreshFirms,
  onZoomFires,
  showFirmsWms,
  onToggleFirmsWms,
  firmsWmsLayer,
  onChangeFirmsWmsLayer,
  firmsWmsWarning,
  destineMetric = 'tempAnomaly',
  onChangeDestineMetric,
  destineGrid,
  destineGridLoading = false,
  destineGridError = null,
  onRefreshDestineGrid,
}) => {
  const [openSection, setOpenSection] = useState<AccordionKey | null>('polygons');
  const [showUnconfiguredAois, setShowUnconfiguredAois] = useState(false);

  const toggleSection = (key: AccordionKey) => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  const wofs = hydroStatus?.wofs;
  const renderableWofs = wofs?.renderableWmsScene;
  const chirps = hydroStatus?.chirpsRamp;

  const polygonsActiveCount = DB_POLYGON_LAYERS.filter((l) =>
    activeLayers.includes(l.id)
  ).length;

  const waterActiveCount =
    (showHistoricalWaterExtent ? 1 : 0) +
    (showNotwaneRiverAndCatchment ? 1 : 0) +
    (showWofsObservedWater && wofs?.wmsGetMapTemplate && renderableWofs ? 1 : 0) +
    (showChirpsRainfall && chirps && chirps.status !== 'unavailable' && (chirps.cells?.length ?? 0) > 0 ? 1 : 0);

  const eoActiveCount = showRealS2 && s2Scene ? 1 : 0;

  const weatherActiveCount = showWeatherNodes && weatherNodes ? 1 : 0;

  const infraActiveCount = showOsmContext && osmData?.status === 'ok' ? 1 : 0;

  const renderToggleRow = (
    checked: boolean,
    onChange: () => void,
    label: string,
    statusLabel?: string,
    statusTone = 'text-slate-300 border-slate-700 bg-slate-900'
  ) => (
    <div className="flex items-center justify-between gap-2">
      <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-100 font-medium min-w-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="accent-[#1B7F79] w-4 h-4 rounded cursor-pointer shrink-0"
        />
        <span className="truncate">{label}</span>
      </label>
      {statusLabel && (
        <span
          className={`px-2 py-0.5 rounded border text-xs shrink-0 ${statusTone}`}
        >
          {statusLabel}
        </span>
      )}
    </div>
  );

  const accordionHeaderClass =
    'w-full px-3.5 py-3 flex items-center justify-between text-left hover:bg-slate-800/40 transition cursor-pointer';

  return (
    <div className="flex flex-col w-full h-full bg-[#040e1a]/98 border-r border-slate-800 overflow-hidden text-slate-200">
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Layer Manager
            </h2>
            <p className="text-xs text-slate-300 truncate">
              Earth observation, hydrology &amp; context
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <SectionInfoButton guideId="layers" align="right" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Layer Manager"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80 text-xs">
        {/* 0. DB-Driven H3 & Catchment Risk Polygons */}
        <section>
          <button
            type="button"
            onClick={() => toggleSection('polygons')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2">
              {openSection === 'polygons' ? (
                <ChevronDown className="w-4 h-4 text-slate-300" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
              <Layers className="w-4 h-4 text-[#1B7F79]" />
              <span className="font-medium text-slate-100">Risk polygons &amp; H3 grids</span>
            </div>
            <span className="font-mono text-xs text-teal-300 tabular-nums">
              {polygonsActiveCount} active
            </span>
          </button>

          {openSection === 'polygons' && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 bg-slate-950/35">
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5">
                {DB_POLYGON_LAYERS.map((layer) => {
                  const isDestine = layer.id === 'destine-era5-grid';
                  const destineBadge = destineGridLoading
                    ? 'Streaming...'
                    : destineGridError
                    ? 'Error'
                    : destineGrid
                    ? `${destineGrid.cellCount} cells`
                    : layer.badge;
                  return (
                    <div key={layer.id} className="space-y-2">
                      {renderToggleRow(
                        activeLayers.includes(layer.id),
                        () => onToggleLayer(layer.id),
                        layer.name,
                        isDestine
                          ? destineBadge
                          : layer.id.startsWith('h3')
                          ? `H3 res-${activeH3Resolution}`
                          : layer.badge,
                        isDestine
                          ? 'text-sky-200 border-sky-500/40 bg-sky-950/60'
                          : 'text-teal-300 border-teal-500/35 bg-teal-500/10'
                      )}
                      {isDestine && activeLayers.includes('destine-era5-grid') && (
                        <div className="pl-6 space-y-2">
                          {onChangeDestineMetric && (
                            <div className="grid grid-cols-3 gap-1">
                              {(
                                [
                                  { id: 'tempAnomaly', label: 'Temp Δ°C' },
                                  { id: 'precipAnomaly', label: 'Rain Δ%' },
                                  { id: 'tempC', label: '2m Temp' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => onChangeDestineMetric(opt.id)}
                                  className={`px-1.5 py-1 rounded text-[11px] font-medium cursor-pointer border transition ${
                                    destineMetric === opt.id
                                      ? 'bg-sky-600/80 border-sky-400 text-white'
                                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          )}
                          {destineGridError && (
                            <div className="p-2 rounded bg-rose-950/50 border border-rose-500/40 text-[11px] text-rose-200">
                              {destineGridError}
                            </div>
                          )}
                          {destineGrid && (
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 font-mono tabular-nums bg-slate-950/70 border border-slate-800 rounded px-2 py-1.5">
                              <span>
                                {destineGrid.summary.meanTempC}°C ·{' '}
                                {destineGrid.summary.meanTempAnomalyC !== null
                                  ? `${destineGrid.summary.meanTempAnomalyC >= 0 ? '+' : ''}${destineGrid.summary.meanTempAnomalyC}°C`
                                  : ''}{' '}
                                · {destineGrid.summary.meanAnnualPrecipMm} mm
                              </span>
                              {onRefreshDestineGrid && (
                                <button
                                  type="button"
                                  onClick={onRefreshDestineGrid}
                                  disabled={destineGridLoading}
                                  className="text-sky-300 hover:text-white cursor-pointer shrink-0"
                                  title="Refresh climate grid"
                                >
                                  <RefreshCw className={`w-3 h-3 ${destineGridLoading ? 'animate-spin' : ''}`} />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="pt-2 border-t border-slate-800/80">
                  {renderToggleRow(
                    extrudePolygons,
                    onToggleExtrudePolygons,
                    '3D polygon extrusion (height by risk)',
                    extrudePolygons ? '3D On' : 'Flat',
                    extrudePolygons
                      ? 'text-amber-200 border-amber-500/40 bg-amber-950/50'
                      : 'text-slate-300 border-slate-700 bg-slate-900'
                  )}
                </div>
                <p className="text-xs text-slate-300 leading-snug">
                  Rendered on the CesiumJS globe (<span className="font-mono tabular-nums">{polygonCountLoaded}</span> geometries cached + live climate grid tiles). Click any cell to inspect telemetry &amp; 12-month graphs.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* 1. Active fires (NASA FIRMS) */}
        <section>
          <button
            type="button"
            id="layer-accordion-fires"
            onClick={() => toggleSection('fires')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2 min-w-0">
              {openSection === 'fires' ? (
                <ChevronDown className="w-4 h-4 text-slate-300 shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
              )}
              <Flame className="w-4 h-4 text-orange-400 shrink-0" />
              <span className="font-medium text-slate-100 truncate">
                Active fires (NASA FIRMS)
              </span>
            </div>
            <span className="font-mono text-xs text-orange-300 tabular-nums shrink-0">
              {showFires ? `${fireVisibleCount.toLocaleString()} shown` : 'Off'}
            </span>
          </button>

          {openSection === 'fires' && (() => {
            const badgeLabel = fireRefreshing
              ? 'Refreshing'
              : fireConnectorStatus === 'live' && fireTotalCount === 0
              ? 'Live (0)'
              : fireConnectorStatus === 'live'
              ? 'Live'
              : fireConnectorStatus === 'configured'
              ? 'Configured'
              : fireConnectorStatus === 'cached'
              ? 'Cached'
              : fireConnectorStatus === 'stale'
              ? 'Stale'
              : fireConnectorStatus === 'error' || fireConnectorStatus === 'failed'
              ? 'Error'
              : fireConnectorStatus === 'unavailable'
              ? 'Unavailable'
              : 'Not synced';
            const badgeTone = fireRefreshing
              ? 'text-sky-200 border-sky-500/40 bg-sky-950/50'
              : fireConnectorStatus === 'live'
              ? 'text-emerald-200 border-emerald-500/40 bg-emerald-950/50'
              : fireConnectorStatus === 'configured' || fireConnectorStatus === 'cached'
              ? 'text-indigo-200 border-indigo-500/40 bg-indigo-950/50'
              : fireConnectorStatus === 'error' ||
                fireConnectorStatus === 'failed' ||
                fireConnectorStatus === 'unavailable'
              ? 'text-rose-200 border-rose-500/40 bg-rose-950/50'
              : 'text-slate-300 border-slate-700 bg-slate-900';

            return (
              <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 bg-slate-950/35">
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5">
                  {renderToggleRow(
                    showFires,
                    onToggleFires,
                    'Show satellite fire observations',
                    badgeLabel,
                    badgeTone
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-300">
                    <span>
                      Showing{' '}
                      <span className="font-mono text-slate-100 tabular-nums">
                        {fireVisibleCount.toLocaleString()}
                      </span>{' '}
                      of{' '}
                      <span className="font-mono text-slate-100 tabular-nums">
                        {fireTotalCount.toLocaleString()}
                      </span>{' '}
                      stored detections
                    </span>
                  </div>
                  {fireLastSyncAt && (
                    <div className="text-xs font-mono text-slate-400 tabular-nums">
                      Last sync: {fireLastSyncAt.slice(0, 19).replace('T', ' ')} UTC
                    </div>
                  )}

                  <div className="space-y-2 pt-1 border-t border-slate-800/80">
                    <div className="space-y-1">
                      <label htmlFor="fire-period-select" className="text-xs text-slate-300 block">
                        Observation period
                      </label>
                      <select
                        id="fire-period-select"
                        value={fireFilters.period}
                        onChange={(e) =>
                          onChangeFireFilters({
                            ...fireFilters,
                            period: e.target.value as FirePeriodFilter,
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-orange-400 cursor-pointer"
                      >
                        <option value="24h">Last 24 hours</option>
                        <option value="48h">Last 48 hours</option>
                        <option value="5d">Last 5 days</option>
                        <option value="all">All stored</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="fire-source-select" className="text-xs text-slate-300 block">
                        Satellite product
                      </label>
                      <select
                        id="fire-source-select"
                        value={fireFilters.source}
                        onChange={(e) =>
                          onChangeFireFilters({
                            ...fireFilters,
                            source: e.target.value,
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-orange-400 cursor-pointer"
                      >
                        <option value="all">All products</option>
                        {fireAvailableSources.map((src) => (
                          <option key={src} value={src}>
                            {formatFireProductLabel(src)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="fire-confidence-select"
                        className="text-xs text-slate-300 block"
                      >
                        Confidence level
                      </label>
                      <select
                        id="fire-confidence-select"
                        value={fireFilters.confidence}
                        onChange={(e) =>
                          onChangeFireFilters({
                            ...fireFilters,
                            confidence: e.target.value as FireConfidenceFilter,
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-orange-400 cursor-pointer"
                      >
                        <option value="all">All levels</option>
                        <option value="high">High</option>
                        <option value="nominal">Nominal</option>
                        <option value="low">Low</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onZoomFires}
                      disabled={fireVisibleCount === 0}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-orange-200 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Zoom to fires</span>
                    </button>
                    <button
                      type="button"
                      id="refresh-firms-btn"
                      onClick={onRefreshFirms}
                      disabled={fireRefreshing}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-orange-950/60 border border-orange-500/40 text-orange-200 hover:bg-orange-900/60 disabled:opacity-50 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${fireRefreshing ? 'animate-spin' : ''}`}
                      />
                      <span>{fireRefreshing ? 'Refreshing...' : 'Refresh FIRMS'}</span>
                    </button>
                  </div>

                  {fireNotice && (
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 leading-snug">
                      {fireNotice}
                    </div>
                  )}

                  {fireLastError && (
                    <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-1.5 leading-snug">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="break-words">{fireLastError}</span>
                    </div>
                  )}

                  {fireTotalCount === 0 ? (
                    <p className="text-xs text-slate-300 leading-snug">
                      No active fire observations stored (0 detections returned is a valid live
                      result).
                    </p>
                  ) : fireVisibleCount === 0 ? (
                    <p className="text-xs text-slate-300 leading-snug">
                      0 detections match the active filters.
                    </p>
                  ) : null}

                  <div className="p-2 rounded-lg bg-amber-950/35 border border-amber-500/35 text-xs text-amber-200 leading-snug">
                    Satellite thermal anomalies / fire observations only — not confirmed wildfires
                    or verified emergencies.
                  </div>

                  <div className="pt-2 border-t border-slate-800/80 space-y-2">
                    {renderToggleRow(
                      showFirmsWms,
                      onToggleFirmsWms,
                      'Regional thermal raster (WMS)',
                      showFirmsWms ? 'On' : 'Opt-in',
                      showFirmsWms
                        ? 'bg-orange-950/60 border-orange-500/40 text-orange-200'
                        : 'bg-slate-950 border-slate-700 text-slate-300'
                    )}
                    {showFirmsWms && (
                      <div className="space-y-1">
                        <label htmlFor="firms-wms-layer-select" className="text-xs text-slate-300 block">
                          WMS raster layer (Southern Africa)
                        </label>
                        <select
                          id="firms-wms-layer-select"
                          value={firmsWmsLayer}
                          onChange={(e) => onChangeFirmsWmsLayer(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-orange-400 cursor-pointer"
                        >
                          {FIRMS_WMS_LAYER_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {firmsWmsWarning && showFirmsWms && (
                      <div className="p-2 rounded-lg bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200 leading-snug">
                        {firmsWmsWarning}
                      </div>
                    )}
                    <p className="text-xs text-slate-400 leading-snug">
                      Proxied server-side via /api/firms/wms (10 min tile cache); your MAP_KEY is
                      never sent to the browser.
                    </p>
                  </div>

                  <p className="text-xs text-slate-400 leading-snug">
                    Botswana national bounding box (derived from BWA ADM0); includes adjacent
                    cross-border detections inside the rectangle.
                  </p>
                </div>
              </div>
            );
          })()}
        </section>

        {/* 2. EO Imagery */}
        <section>
          <button
            type="button"
            onClick={() => toggleSection('eo')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2">
              {openSection === 'eo' ? (
                <ChevronDown className="w-4 h-4 text-slate-300" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
              <Satellite className="w-4 h-4 text-cyan-400" />
              <span className="font-medium text-slate-100">Earth observation</span>
            </div>
            <span className="font-mono text-xs text-cyan-300 tabular-nums">
              {eoActiveCount} active
            </span>
          </button>

          {openSection === 'eo' && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-3 bg-slate-950/35">
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5">
                {renderToggleRow(
                  showRealS2,
                  onToggleRealS2,
                  'Sentinel-2 L2A (Planetary Computer)',
                  s2Status === 'ok'
                    ? 'Live'
                    : s2Status === 'stale'
                    ? 'Stale'
                    : s2Status === 'loading'
                    ? 'Loading'
                    : s2Status === 'throttled'
                    ? '429'
                    : s2Status === 'network-error'
                    ? 'Error'
                    : 'On-demand',
                  s2Status === 'ok'
                    ? 'text-cyan-300 border-cyan-500/35 bg-cyan-500/10'
                    : s2Status === 'network-error'
                    ? 'text-rose-300 border-rose-500/35 bg-rose-500/10'
                    : 'text-slate-300 border-slate-700 bg-slate-900'
                )}

                {verifiedAois.length > 0 && (
                  <div className="space-y-1">
                    <label
                      htmlFor="s2-aoi-select"
                      className="text-xs text-slate-300 block"
                    >
                      Verified AOI boundary
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        id="s2-aoi-select"
                        value={selectedAoi?.id || ''}
                        onChange={(e) => onSelectAoi(e.target.value)}
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
                      >
                        {verifiedAois.map((aoi) => (
                          <option key={aoi.id} value={aoi.id}>
                            {aoi.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={onZoomS2Aoi}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-cyan-200 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
                        title="Zoom to verified AOI boundary"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Zoom</span>
                      </button>
                    </div>
                  </div>
                )}

                {selectedAoi && (
                  <div className="text-xs text-slate-300 space-y-0.5 bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
                    <div className="text-slate-100 font-medium">{selectedAoi.attribution}</div>
                    <div>
                      {selectedAoi.source} · {selectedAoi.license}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangeS2Mode('visual')}
                    className={`px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition ${
                      s2Mode === 'visual'
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    True color
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeS2Mode('ndvi')}
                    className={`px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition ${
                      s2Mode === 'ndvi'
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {SENTINEL2_NDVI_SPEC.shortLabel}
                  </button>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>
                      Layer opacity{' '}
                      <span className="font-mono tabular-nums">
                        {(overlayOpacity * 100).toFixed(0)}%
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={onRefreshStac}
                      disabled={s2Status === 'loading'}
                      className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          s2Status === 'loading' ? 'animate-spin text-cyan-400' : ''
                        }`}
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
                    className="w-full accent-cyan-400 h-1.5 bg-slate-800 rounded cursor-pointer"
                  />
                </div>

                {(s2Status === 'no-scene' ||
                  s2Status === 'throttled' ||
                  s2Status === 'network-error') && (
                  <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{s2StatusMessage}</span>
                  </div>
                )}

                {s2TileWarning && (
                  <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200">
                    {s2TileWarning}
                  </div>
                )}

                {s2Scene && (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-300">Acquired</span>
                      <span className="font-mono text-slate-100 tabular-nums">
                        {new Date(s2Scene.datetime).toISOString().replace('T', ' ').slice(0, 16)}{' '}
                        UTC
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-300">Cloud / age</span>
                      <span className="font-mono text-slate-100 tabular-nums">
                        {s2Scene.cloudCover}% · {s2Scene.ageDays}d{s2Scene.stale ? ' (stale)' : ''}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-cyan-200 break-all">{s2Scene.id}</div>
                  </div>
                )}

                {s2Mode === 'ndvi' && (
                  <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-lg p-2.5 space-y-1.5 text-xs">
                    <div className="font-medium text-emerald-300">{SENTINEL2_NDVI_SPEC.name}</div>
                    <div className="text-slate-200 font-mono">
                      {SENTINEL2_NDVI_SPEC.displayFormula} · {SENTINEL2_NDVI_SPEC.units} (
                      {formatNdviRangeLabel()})
                    </div>
                    <div
                      className="h-2.5 w-full rounded border border-white/15"
                      style={{ background: getNdviLegendGradientCss() }}
                    />
                    <div className="flex justify-between font-mono text-xs text-slate-200 tabular-nums">
                      {SENTINEL2_NDVI_SPEC.legendStops.map((stop) => (
                        <span key={stop.label}>{stop.label}</span>
                      ))}
                    </div>
                    <div className="text-xs text-amber-200 leading-snug">
                      {SENTINEL2_NDVI_SPEC.nonThermalDisclaimer}
                    </div>
                  </div>
                )}

                {unconfiguredAois.length > 0 && (
                  <div className="border-t border-slate-800/80 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowUnconfiguredAois((v) => !v)}
                      className="w-full flex items-center justify-between text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      <span>
                        Unconfigured sites (
                        <span className="font-mono tabular-nums">{unconfiguredAois.length}</span>)
                      </span>
                      {showUnconfiguredAois ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </button>
                    {showUnconfiguredAois && (
                      <div className="mt-2 space-y-1.5">
                        {unconfiguredAois.map((u) => (
                          <div
                            key={u.id}
                            className="p-2 rounded bg-slate-950 border border-slate-800 text-xs"
                          >
                            <div className="text-slate-100 font-medium">{u.name}</div>
                            <div className="text-slate-300">Needed: {u.neededBoundarySource}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 3. Water & Rainfall */}
        <section>
          <button
            type="button"
            onClick={() => toggleSection('water')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2">
              {openSection === 'water' ? (
                <ChevronDown className="w-4 h-4 text-slate-300" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
              <Waves className="w-4 h-4 text-sky-400" />
              <span className="font-medium text-slate-100">Water &amp; rainfall</span>
            </div>
            <span className="font-mono text-xs text-sky-300 tabular-nums">
              {waterActiveCount} active
            </span>
          </button>

          {openSection === 'water' && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-3 bg-slate-950/35">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">Gaborone Dam — Notwane hydrology</span>
                <button
                  type="button"
                  onClick={onRefreshHydro}
                  disabled={hydroLoading}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${hydroLoading ? 'animate-spin text-sky-400' : ''}`}
                  />
                  <span>Refresh hydro</span>
                </button>
              </div>

              {hydroError && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs">
                  {hydroError}
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                {renderToggleRow(
                  showHistoricalWaterExtent,
                  onToggleHistoricalWaterExtent,
                  'Historical water extent',
                  'Historical',
                  'text-cyan-300 border-cyan-500/30 bg-cyan-500/10'
                )}
                <div className="text-xs text-slate-300 space-y-1.5">
                  <div>
                    {DE_AFRICA_GABORONE_DAM_WATERBODY.attribution} · UID{' '}
                    <span className="font-mono text-cyan-200">
                      {DE_AFRICA_GABORONE_DAM_WATERBODY.uid}
                    </span>{' '}
                    (wb_id{' '}
                    <span className="font-mono">{DE_AFRICA_GABORONE_DAM_WATERBODY.wbId}</span> · ~
                    <span className="font-mono tabular-nums">
                      {DE_AFRICA_GABORONE_DAM_WATERBODY.areaKm2}
                    </span>{' '}
                    km²)
                  </div>
                  <div className="text-amber-200">
                    Historical waterbody outline only — not current capacity or flood extent.
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={onZoomDam}
                      className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer"
                    >
                      Zoom dam
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspectInSentinel2('dea-wb-ked7m5wwuf')}
                      className="px-2.5 py-1 rounded bg-cyan-950/60 border border-cyan-500/30 text-xs text-cyan-200 hover:text-white cursor-pointer"
                    >
                      Inspect in Sentinel-2
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                {renderToggleRow(
                  showNotwaneRiverAndCatchment,
                  onToggleNotwaneRiverAndCatchment,
                  'Notwane river & upstream catchment',
                  'Static',
                  'text-slate-200 border-slate-700 bg-slate-800'
                )}
                <div className="text-xs text-slate-300 space-y-1.5">
                  <div>
                    HydroRIVERS{' '}
                    <span className="font-mono tabular-nums">
                      {NOTWANE_RIVER_METADATA.reachCount}
                    </span>{' '}
                    reaches (
                    <span className="font-mono tabular-nums">
                      {NOTWANE_RIVER_METADATA.totalLengthKm}
                    </span>{' '}
                    km) · HydroBASINS L7 (
                    <span className="font-mono tabular-nums">
                      {NOTWANE_CATCHMENT_METADATA.totalAreaKm2}
                    </span>{' '}
                    km²)
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={onZoomCatchment}
                      className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer"
                    >
                      Zoom catchment
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspectInSentinel2('hydrosheds-notwane-catchment')}
                      className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer"
                    >
                      Inspect in Sentinel-2
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                {renderToggleRow(
                  showWofsObservedWater,
                  onToggleWofsObservedWater,
                  'Observed surface water',
                  wofs?.status === 'ok' && renderableWofs
                    ? 'DE Africa WOfS'
                    : hydroLoading
                    ? 'Querying'
                    : wofs?.status === 'no-scene'
                    ? 'No scene'
                    : wofs?.status === 'network-error'
                    ? 'Unavailable'
                    : 'On-demand',
                  wofs?.status === 'ok' && renderableWofs
                    ? 'text-blue-300 border-blue-500/35 bg-blue-500/10'
                    : 'text-slate-300 border-slate-700 bg-slate-900'
                )}

                <div className="space-y-1">
                  <label htmlFor="wofs-aoi-select" className="text-xs text-slate-300 block">
                    Clipping AOI
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      id="wofs-aoi-select"
                      value={wofsAoiId}
                      onChange={(e) => {
                        const next = e.target.value as WofsAoiId;
                        onSelectWofsAoi(next);
                        onZoomWofsAoi(next);
                      }}
                      className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none cursor-pointer"
                    >
                      <option value="dea-wb-ked7m5wwuf">
                        Gaborone Dam — Historical extent
                      </option>
                      <option value="hydrosheds-notwane-catchment">
                        Notwane upstream catchment
                      </option>
                    </select>
                    <button
                      type="button"
                      onClick={() => onZoomWofsAoi(wofsAoiId)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 hover:text-white cursor-pointer"
                      title="Zoom to WOfS AOI"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {renderableWofs && (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-300">Date</span>
                      <span className="font-mono text-blue-200 tabular-nums">
                        {renderableWofs.date}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-300">Platform / cloud</span>
                      <span className="font-mono tabular-nums">
                        {renderableWofs.platform} · {renderableWofs.cloudCover}%
                      </span>
                    </div>
                    <div className="font-mono text-slate-300 break-all">{renderableWofs.title}</div>
                  </div>
                )}

                {wofs?.message && <div className="text-xs text-slate-200">{wofs.message}</div>}
                {wofs?.wmsTimeLagNote && (
                  <div className="text-xs text-amber-200">{wofs.wmsTimeLagNote}</div>
                )}
                {wofsTileWarning && (
                  <div className="text-xs text-amber-200">{wofsTileWarning}</div>
                )}

                <div className="grid grid-cols-2 gap-1.5 text-xs pt-1 border-t border-slate-800/70">
                  {WOFS_OBSERVATIONS_LEGEND.map((item) => (
                    <div key={item.label} className="flex items-center gap-1.5">
                      <span
                        className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-slate-200 truncate">{item.label}</span>
                    </div>
                  ))}
                </div>
                <div className="text-xs text-amber-200 leading-snug">
                  Observed surface water only — does not establish a flood.
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                {renderToggleRow(
                  showChirpsRainfall,
                  onToggleChirpsRainfall,
                  'CHIRPS precipitation (Botswana & catchment)',
                  chirps?.status === 'ok'
                    ? chirps.cached
                      ? 'Cached'
                      : 'Live'
                    : chirps?.status === 'stale'
                    ? 'Archive'
                    : hydroLoading
                    ? 'Querying'
                    : chirps
                    ? 'Unavailable'
                    : 'On-demand',
                  chirps?.status === 'ok'
                    ? 'text-sky-300 border-sky-500/35 bg-sky-500/10'
                    : 'text-amber-300 border-amber-500/35 bg-slate-900'
                )}
                <div className="text-xs text-slate-300 flex items-center gap-1.5">
                  <CloudRain className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>
                    {chirps?.source || CHIRPS_PRELIM_SPEC.source} ·{' '}
                    {chirps?.resolution || CHIRPS_PRELIM_SPEC.resolution}
                  </span>
                </div>

                {chirps && chirps.status !== 'unavailable' ? (
                  <div className="space-y-1.5">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-300">Latest pass</span>
                        <span className="font-mono text-sky-200 tabular-nums">
                          {chirps.observationDate}
                          {typeof chirps.ageDays === 'number' ? ` (${chirps.ageDays}d lag)` : ''}
                        </span>
                      </div>
                      {chirps.regionalSummary && (
                        <div className="font-mono flex justify-between pt-1 border-t border-slate-800/70 tabular-nums text-sky-200">
                          <span>BWA mean {chirps.regionalSummary.meanMm} mm/d</span>
                          <span>Max {chirps.regionalSummary.maxMm} mm/d</span>
                        </div>
                      )}
                      {chirps.summary && (
                        <div className="font-mono flex justify-between pt-1 border-t border-slate-800/70 tabular-nums text-slate-300">
                          <span>Catchment mean {chirps.summary.meanMm} mm/d</span>
                          <span>Max {chirps.summary.maxMm} mm/d</span>
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {CHIRPS_RAINFALL_RAMP.map((bin) => (
                        <div key={bin.label} className="flex items-center gap-1.5">
                          <span
                            className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                            style={{ backgroundColor: bin.swatch }}
                          />
                          <span className="text-slate-200 truncate">{bin.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-300">
                    {chirps?.reason ||
                      'Toggle on or click Refresh hydro to load official UCSB CHIRPS Botswana rainfall.'}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 4. DB Weather Stations */}
        <section>
          <button
            type="button"
            onClick={() => toggleSection('weather')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2">
              {openSection === 'weather' ? (
                <ChevronDown className="w-4 h-4 text-slate-300" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
              <Compass className="w-4 h-4 text-teal-400" />
              <span className="font-medium text-slate-100">Weather stations</span>
            </div>
            <span className="font-mono text-xs text-teal-300 tabular-nums">
              {weatherActiveCount} active
            </span>
          </button>

          {openSection === 'weather' && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 bg-slate-950/35">
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                {renderToggleRow(
                  showWeatherNodes,
                  onToggleWeatherNodes,
                  'Synced DB weather stations',
                  weatherStatus === 'synced'
                    ? weatherNodes?.date ?? 'Synced'
                    : weatherStatus === 'loading'
                    ? 'Loading'
                    : 'Unavailable',
                  weatherStatus === 'synced'
                    ? 'text-teal-300 border-teal-500/35 bg-teal-500/10'
                    : 'text-amber-300 border-amber-500/35 bg-amber-500/10'
                )}

                {weatherNodes ? (
                  <>
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
                      {[weatherNodes.gaborone, weatherNodes.maun, weatherNodes.kasane].map((st) => (
                        <div key={st.assetId} className="flex items-center justify-between gap-2">
                          <span className="text-slate-300 truncate">{st.label}</span>
                          <span className="font-mono text-slate-100 tabular-nums shrink-0">
                            {st.tempMaxC ?? '—'}°C · {st.precipMm ?? '—'} mm · {st.windMaxKmh ?? '—'} km/h
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="text-xs text-slate-300 font-mono truncate">
                      Source: {weatherNodes.source} · {weatherNodes.fetchedAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-amber-200">
                    {weatherStatus === 'loading'
                      ? 'Loading stored station observations...'
                      : 'Station observations unavailable in database.'}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 5. Infrastructure */}
        <section>
          <button
            type="button"
            onClick={() => toggleSection('infrastructure')}
            className={accordionHeaderClass}
          >
            <div className="flex items-center gap-2">
              {openSection === 'infrastructure' ? (
                <ChevronDown className="w-4 h-4 text-slate-300" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
              <Building2 className="w-4 h-4 text-amber-400" />
              <span className="font-medium text-slate-100">Infrastructure context</span>
            </div>
            <span className="font-mono text-xs text-amber-300 tabular-nums">
              {infraActiveCount} active
            </span>
          </button>

          {openSection === 'infrastructure' && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-3 bg-slate-950/35">
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-100">Local OSM context</span>
                  <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-950 text-xs text-amber-300">
                    {osmStatus === 'loading'
                      ? 'Querying'
                      : osmStatus === 'throttled'
                      ? 'Rate limited'
                      : osmStatus === 'timeout'
                      ? 'Timed out'
                      : osmStatus === 'error'
                      ? 'Unavailable'
                      : osmStatus === 'empty'
                      ? 'Empty'
                      : osmStatus === 'ok' && osmData?.cached
                      ? 'Cached'
                      : osmStatus === 'ok'
                      ? 'Loaded'
                      : 'On-demand'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onFetchOsmContext}
                    disabled={osmStatus === 'loading'}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-amber-950/60 border border-amber-500/40 text-amber-200 hover:bg-amber-900/70 text-xs font-medium cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${osmStatus === 'loading' ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {osmStatus === 'loading' ? 'Querying view...' : 'Query local OSM'}
                    </span>
                  </button>
                  {(showOsmContext || osmStatus !== 'idle') && (
                    <button
                      type="button"
                      onClick={onClearOsmContext}
                      className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-300 leading-snug">
                  Bounded local window inside Gaborone–Notwane. Buildings are shown at mapped
                  center points, not surveyed footprints.
                </p>

                {osmMessage && (osmStatus === 'throttled' || osmStatus === 'timeout' || osmStatus === 'error' || osmStatus === 'empty') && (
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 text-xs">
                    {osmMessage}
                  </div>
                )}

                {osmData && (osmStatus === 'ok' || osmStatus === 'empty') && (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
                    <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums">
                      <div className="bg-slate-900 rounded p-1.5 text-amber-300">
                        {osmData.counts.roads} roads
                      </div>
                      <div className="bg-slate-900 rounded p-1.5 text-slate-100">
                        {osmData.counts.buildings} centers
                      </div>
                      <div className="bg-slate-900 rounded p-1.5 text-emerald-300">
                        {osmData.counts.facilities} facil
                      </div>
                    </div>
                    <a
                      href={osmData.licenseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-300 underline inline-flex items-center gap-1 text-xs"
                    >
                      <span>
                        {osmData.attribution} ({osmData.licenseName})
                      </span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
