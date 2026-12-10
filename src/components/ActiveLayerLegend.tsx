import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { CHIRPS_RAINFALL_RAMP } from '../data/chirpsConfig';
import { WOFS_OBSERVATIONS_LEGEND } from '../data/gaboroneNotwaneHydro';
import {
  formatNdviRangeLabel,
  getNdviLegendGradientCss,
  SENTINEL2_NDVI_SPEC,
} from '../data/sentinel2Config';
import { getPolygonRampMeta } from '../utils/colorRamps';
import {
  AoiBoundaryRecord,
  GaboroneNotwaneHydroStatus,
  OsmContextResponse,
  RenderedLayerItem,
  Sentinel2Mode,
  Sentinel2SceneMetadata,
  StacSearchStatus,
} from '../types/gcdtp';

interface ActiveLayerLegendProps {
  renderedLayers: RenderedLayerItem[];
  s2Mode: Sentinel2Mode;
  s2Scene: Sentinel2SceneMetadata | null;
  s2Status: StacSearchStatus;
  selectedAoi: AoiBoundaryRecord | null;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  osmData: OsmContextResponse | null;
  overlayOpacity: number;
  onChangeOpacity: (val: number) => void;
}

export const ActiveLayerLegend: React.FC<ActiveLayerLegendProps> = ({
  renderedLayers,
  s2Mode,
  s2Scene,
  s2Status,
  selectedAoi,
  hydroStatus,
  osmData,
  overlayOpacity,
  onChangeOpacity,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string>(
    renderedLayers[0]?.id ?? ''
  );

  useEffect(() => {
    if (
      renderedLayers.length > 0 &&
      !renderedLayers.some((item) => item.id === selectedLayerId)
    ) {
      setSelectedLayerId(renderedLayers[0].id);
    }
  }, [renderedLayers, selectedLayerId]);

  if (renderedLayers.length === 0) return null;

  const activeItem =
    renderedLayers.find((item) => item.id === selectedLayerId) ?? renderedLayers[0];

  const getOverlayGradient = (id: string) => {
    if (id.includes('flood')) return 'from-sky-900 via-blue-500 to-cyan-300';
    if (id.includes('ndvi')) return 'from-amber-800 via-emerald-600 to-teal-300';
    if (id.includes('drought')) return 'from-amber-400 via-orange-500 to-red-600';
    return 'from-teal-500 via-sky-500 to-indigo-400';
  };

  return (
    <div
      id="active-layer-legend"
      className="w-72 max-w-[calc(100vw-24px)] bg-slate-950/94 backdrop-blur-md border border-slate-800 rounded-xl shadow-2xl text-slate-100 overflow-hidden"
    >
      <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[#1B7F79] shrink-0" />
          <span className="text-xs font-semibold text-slate-100 truncate">
            Legend (<span className="font-mono tabular-nums">{renderedLayers.length}</span> active)
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand legend' : 'Collapse legend'}
          className="p-1 text-slate-300 hover:text-white cursor-pointer"
        >
          {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {!collapsed && (
        <div className="p-3.5 space-y-3 text-xs">
          {renderedLayers.length > 1 && (
            <div className="flex flex-wrap gap-1.5 border-b border-slate-800/70 pb-2.5">
              {renderedLayers.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedLayerId(item.id)}
                  className={`px-2 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                    activeItem.id === item.id
                      ? 'bg-[#1B7F79] text-white'
                      : 'bg-slate-900 text-slate-300 hover:text-white'
                  }`}
                >
                  {item.name}
                </button>
              ))}
            </div>
          )}

          {activeItem.kind === 'polygon-risk' && (() => {
            const meta = getPolygonRampMeta(activeItem.metricMode || 'drought');
            return (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-teal-300 truncate">{meta.title}</span>
                  <span className="text-xs font-mono text-slate-300 shrink-0">
                    {activeItem.statusLabel}
                  </span>
                </div>
                <div
                  className="h-2.5 w-full rounded border border-white/20"
                  style={{ background: meta.gradientCss }}
                />
                <div className="flex justify-between font-mono text-[11px] text-slate-200 tabular-nums">
                  {meta.stops.map((st) => (
                    <span key={st}>{st}</span>
                  ))}
                </div>
                <div className="text-[11px] text-slate-300 leading-snug">
                  <span className="font-mono text-slate-200">{meta.units}</span> · {meta.note}
                </div>
                {activeItem.sourceNote && (
                  <div className="text-[11px] text-slate-400 truncate">
                    Source: {activeItem.sourceNote}
                  </div>
                )}
              </div>
            );
          })()}

          {activeItem.kind === 'hydro-rivers' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sky-300">HydroRIVERS Africa</span>
                <span className="text-xs text-slate-300">{activeItem.statusLabel}</span>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-200">
                <span className="flex items-center gap-1.5">
                  <span className="w-4 h-1 bg-sky-400 rounded" /> Order 5+
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-sky-500/80 rounded" /> Order 3–4
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-4 h-px bg-sky-300/60" /> Order 2
                </span>
              </div>
              <p className="text-[11px] text-slate-300">
                3,000 Strahler-classified Botswana &amp; transboundary river reaches.
              </p>
            </div>
          )}

          {activeItem.kind === 'asset-footprints' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-emerald-300">OSM / Reservoir Footprints</span>
                <span className="text-xs text-slate-300">{activeItem.statusLabel}</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-snug">
                Verified OSM polygons for Morupule B (0.54 km²), Gaborone Dam (15.82 km²), Orapa (1.60 km²), Jwaneng (11.81 km²), and Okavango Delta (11,685.9 km²).
              </p>
            </div>
          )}

          {activeItem.kind === 's2' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-cyan-300 truncate">
                  {selectedAoi?.name || activeItem.name}
                </span>
                <span className="text-xs text-slate-300 shrink-0">
                  {s2Mode === 'ndvi' ? 'NDVI' : 'True Color'}
                </span>
              </div>
              {s2Scene ? (
                <div className="font-mono text-xs text-slate-300 flex justify-between tabular-nums">
                  <span>{new Date(s2Scene.datetime).toISOString().slice(0, 10)}</span>
                  <span>Cloud {s2Scene.cloudCover}%</span>
                </div>
              ) : (
                <div className="text-xs text-slate-300">Status: {s2Status}</div>
              )}
              {s2Mode === 'ndvi' && (
                <div className="space-y-1.5 pt-1">
                  <div
                    className="h-2.5 w-full rounded border border-white/15"
                    style={{ background: getNdviLegendGradientCss() }}
                  />
                  <div className="flex justify-between font-mono text-xs text-slate-300 tabular-nums">
                    {SENTINEL2_NDVI_SPEC.legendStops.map((stop) => (
                      <span key={stop.label}>{stop.label}</span>
                    ))}
                  </div>
                  <div className="text-xs text-slate-300">
                    {SENTINEL2_NDVI_SPEC.units} · {formatNdviRangeLabel()}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeItem.kind === 'wofs' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-blue-300">Observed surface water</span>
                <span className="text-xs text-slate-300">DE Africa WOfS</span>
              </div>
              {hydroStatus?.wofs.renderableWmsScene && (
                <div className="font-mono text-xs text-slate-300 flex justify-between tabular-nums">
                  <span>{hydroStatus.wofs.renderableWmsScene.date}</span>
                  <span>Cloud {hydroStatus.wofs.renderableWmsScene.cloudCover}%</span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-1.5 text-xs">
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
              <div className="text-xs text-amber-300 leading-snug">
                Observed surface water only — does not establish a flood.
              </div>
            </div>
          )}

          {activeItem.kind === 'chirps' && hydroStatus?.chirpsRamp && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sky-300">CHIRPS v3 Preliminary</span>
                <span className="font-mono text-xs text-slate-300 tabular-nums">
                  {hydroStatus.chirpsRamp.observationDate || 'Catchment'}
                </span>
              </div>
              {hydroStatus.chirpsRamp.summary && (
                <div className="font-mono text-xs text-slate-200 tabular-nums">
                  Mean {hydroStatus.chirpsRamp.summary.meanMm} · Max{' '}
                  {hydroStatus.chirpsRamp.summary.maxMm} mm/day
                </div>
              )}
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
          )}

          {activeItem.kind === 'osm' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-amber-300">Local OSM context</span>
                <span className="text-xs text-slate-300">
                  {osmData?.cached ? 'Cached' : 'Loaded'}
                </span>
              </div>
              {osmData && (
                <div className="font-mono text-xs text-slate-200 tabular-nums">
                  {osmData.counts.roads} roads · {osmData.counts.buildings} centers ·{' '}
                  {osmData.counts.facilities} facilities
                </div>
              )}
              <div className="text-xs text-slate-300 leading-snug">
                Context only; buildings shown at center points. © OpenStreetMap contributors.
              </div>
            </div>
          )}

          {(activeItem.kind === 'water-extent' ||
            activeItem.kind === 'river-catchment' ||
            activeItem.kind === 'weather' ||
            activeItem.kind === 'satellite' ||
            activeItem.kind === 'overlay') && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-100 truncate">{activeItem.name}</span>
                <span className="text-xs text-amber-300 shrink-0">{activeItem.statusLabel}</span>
              </div>
              {activeItem.kind === 'overlay' && (
                <>
                  <div
                    className={`h-2 w-full bg-gradient-to-r ${getOverlayGradient(
                      activeItem.id
                    )} rounded`}
                  />
                  <p className="text-xs text-amber-300">
                    ILLUSTRATIVE reference boundary/marker (not derived from live sensor telemetry).
                  </p>
                </>
              )}
              {activeItem.kind === 'weather' && (
                <p className="text-xs text-slate-300">
                  Live point measurements at Gaborone, Maun, and Kasane.
                </p>
              )}
              {activeItem.kind === 'water-extent' && (
                <p className="text-xs text-slate-300">
                  Historical DE Africa waterbody outline (UID ked7m5wwuf).
                </p>
              )}
              {activeItem.kind === 'river-catchment' && (
                <p className="text-xs text-slate-300">
                  HydroRIVERS Notwane reaches and HydroBASINS Level-7 upstream catchment.
                </p>
              )}
              {activeItem.kind === 'satellite' && (
                <p className="text-xs text-amber-300">
                  ILLUSTRATIVE orbital pass marker (simulated telemetry).
                </p>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>Overlay opacity</span>
              <span className="font-mono text-slate-100 tabular-nums">
                {(overlayOpacity * 100).toFixed(0)}%
              </span>
            </div>
            <input
              type="range"
              min="0.10"
              max="0.95"
              step="0.05"
              value={overlayOpacity}
              onChange={(e) => onChangeOpacity(parseFloat(e.target.value))}
              className="w-full accent-[#1B7F79] h-1.5 bg-slate-800 rounded cursor-pointer"
            />
          </div>
        </div>
      )}
    </div>
  );
};
