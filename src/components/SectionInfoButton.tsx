import React, { useEffect, useRef, useState } from 'react';
import { Compass, HelpCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export type SectionGuideId =
  | 'command-centre'
  | 'toolbar'
  | 'views'
  | 'layers'
  | 'models'
  | 'advisor'
  | 'story'
  | 'context'
  | 'legend'
  | 'timeline'
  | 'sector-intelligence'
  | 'simulation-lab'
  | 'data-integration'
  | 'platform-audit';

export interface SectionGuide {
  title: string;
  summary: string;
  connectsTo: string;
  howToUse: string;
  outputs: string;
}

export const SECTION_GUIDES: Record<SectionGuideId, SectionGuide> = {
  'command-centre': {
    title: 'Command Centre (Cesium 3D Globe)',
    summary:
      'The primary spatial canvas for monitoring Botswana & SADC infrastructure, terrain relief, climate hazard grids, and active fires.',
    connectsTo:
      'Cesium ion (World Terrain, Bing Maps Aerial, OSM 3D Buildings, Geocoder), DestinE Earth Data Hub (ERA5-Land Zarr spatial heatmaps), Open-Meteo telemetry, NASA FIRMS, Planetary Computer Sentinel-2, and DE Africa WOfS.',
    howToUse:
      'Orbit, zoom, or click any asset marker, fire detection, DestinE climate cell, or risk hexagon to inspect details. Use the left icon rail to open tools on demand.',
    outputs:
      'Live 3D/2D situational picture with ground elevation readouts, Botswana DestinE climate polygons, risk-colored infrastructure markers, and clickable spatial diagnostics.',
  },
  toolbar: {
    title: 'Globe Controls Toolbar',
    summary:
      'Compact quick-actions bar for searching locations, switching basemaps, toggling 3D/2D view, terrain, lighting, measurements, and exports.',
    connectsTo:
      'Cesium ion Geocoder (with Nominatim fallback), Cesium World Terrain, Bing Aerial / OpenTopoMap / CARTO basemaps, and OSM 3D Buildings.',
    howToUse:
      'Click any icon to toggle a control or open its popover. All popovers automatically close when clicking outside or pressing Escape.',
    outputs:
      'Place navigation, geodesic distance readouts, split-screen comparison view, shareable URL state, and PNG snapshots.',
  },
  views: {
    title: 'Operational Views',
    summary:
      'One-click hazard presets that configure the globe layers, camera framing, and summary metrics for rapid briefings.',
    connectsTo:
      'SQLite polygon risk series (H3 drought/heat grids, HydroBASINS catchments, ADM1 districts) and Open-Meteo ERA5 baselines.',
    howToUse:
      'Select Drought hex map, Catchment flood, Heat anomaly, or Custom view to jump straight to that operational lens.',
    outputs:
      'Pre-styled thematic globe view alongside ADM1 rankings, catchment inflow summaries, and thermal derating advisories.',
  },
  layers: {
    title: 'Layers & EO Overlays',
    summary:
      'Controls every active geospatial layer on the Cesium globe — risk polygons, satellite imagery, observed water, rainfall, OSM context, and active fires.',
    connectsTo:
      'DestinE Earth Data Hub (ERA5-Land Zarr heatmaps), Planetary Computer Sentinel-2 L2A, Digital Earth Africa WOfS, UCSB CHIRPS v3, HydroSHEDS, OpenStreetMap Overpass, and NASA FIRMS / EONET.',
    howToUse:
      'Toggle layers on/off, switch DestinE heatmap metrics (Temp Anomaly °C, Precip Anomaly %, 2m Temp °C), adjust overlay opacity, or filter NASA FIRMS detections.',
    outputs:
      'Real-time layered overlays on the globe plus automatic Legend entries reflecting every active source.',
  },
  models: {
    title: '3D Models & Gaussian Splats',
    summary:
      'Workspace for uploading, managing, and flying to georeferenced GLB/glTF engineering meshes and Gaussian splat scenes.',
    connectsTo:
      'Local /api/models file storage and the CesiumJS 3D scene primitive layer (plus dedicated WebGL splat viewer).',
    howToUse:
      'Upload a 3D mesh or splat file, assign coordinates, then click Fly to place it on the globe or open the splat inspector.',
    outputs:
      'Site-scale 3D twin geometry anchored directly onto real terrain for asset inspection.',
  },
  advisor: {
    title: 'AI Decision Advisor',
    summary:
      'Generates structured climate-risk briefings grounded strictly in stored database telemetry for the selected asset, polygon, or portfolio.',
    connectsTo:
      'Server-side /api/briefing (Gemini API via GEMINI_API_KEY) backed by live SQLite observations, risk scores, and active layers.',
    howToUse:
      'Select an asset or polygon (or leave unselected for a portfolio briefing), then run the briefing. Suggested map actions execute automatically.',
    outputs:
      'Evidence-backed executive briefing, cited telemetry facts, and automated camera/layer actions.',
  },
  story: {
    title: 'Guided Story Tour',
    summary:
      'Curated multi-stop briefing across Botswana’s signature climate risks — drought grids, catchment flooding, thermal stress, and seasonal flood pulses.',
    connectsTo:
      'Operational view presets, Cesium camera flights, and live polygon risk summaries.',
    howToUse:
      'Step forward or backward through the tour stops to fly the globe and switch hazard overlays in narrative sequence.',
    outputs:
      'Coherent stakeholder walkthrough ready for command-centre presentations.',
  },
  context: {
    title: 'Context & Asset Telemetry Panel',
    summary:
      'Right-hand detail drawer displaying live metrics, historical series, risk drivers, and alerts for the selected asset, fire hotspot, or polygon.',
    connectsTo:
      'DestinE Earth Data Hub (ERA5-Land 12-month climatology & anomalies), Open-Meteo forecasts/ERA5/GloFAS, NASA FIRMS detections, polygon_risk records, and the platform alert log.',
    howToUse:
      'Stays hidden until you click an asset, fire marker, DestinE climate polygon, or the Context button. Close it anytime or press Escape to keep the globe unobstructed.',
    outputs:
      'Asset risk breakdown, DestinE 12-month temperature & precipitation charts, fire telemetry (FRP, satellite, confidence), polygon provenance, and alert actions.',
  },
  legend: {
    title: 'Active Layer Legend',
    summary:
      'On-demand key showing color ramps, units, confidence symbols, and source labels for every layer currently rendered on the globe.',
    connectsTo:
      'Dynamically mirrors active layers managed in the Layers drawer and Operational Views.',
    howToUse:
      'Starts collapsed to keep the globe clear. Click the Legend pill to inspect scales or adjust overlay opacity; press Escape or click outside to collapse.',
    outputs:
      'Accurate color-scale interpretation, observation timestamps, and source transparency.',
  },
  timeline: {
    title: 'Temporal Risk Timeline',
    summary:
      'Scrubs between historical observations, live forecasts, and multi-day simulation scenario runs across the globe.',
    connectsTo:
      'Daily polygon_risk series and persisted /api/simulate scenario trajectories.',
    howToUse:
      'Drag the slider, press Play, or use Left/Right arrow keys to animate risk evolution. Click Exit scenario to return to live observations.',
    outputs:
      'Time-synchronized H3 hexagons, catchment risk shading, and asset scores across past, present, and scenario days.',
  },
  'sector-intelligence': {
    title: 'Sector Intelligence',
    summary:
      'Landing workspace for four operational sector modules: Climate Intelligence, Mining & Infrastructure, Renewable Energy, and Agriculture & Food Security.',
    connectsTo:
      'Existing /api/destine/sector/{sector} analysis service (ERA5-Land, CMIP6 and Copernicus GLO-90 DSM), the shared Cesium globe, and the Simulation Lab stress engine.',
    howToUse:
      'Pick a sector card to open its workspace. The geographic asset selected in the Command Centre is carried in as context and can be changed inside the workspace; Climate Intelligence exposes sub-workspaces for climate, CMIP6 projections, water and hydrology, and terrain.',
    outputs:
      'Sector KPIs, screening risk indicators, projection summaries, terrain and hydrology context, plus exportable attributed reports.',
  },
  'simulation-lab': {
    title: 'Simulation Lab & DestinE Sector Intelligence',
    summary:
      'Run portfolio water-balance/thermal stress simulations or switch into Mining, Agriculture, Renewable Energy, and Climate Intelligence analytical modules.',
    connectsTo:
      'Server-side /api/simulate engine plus DestinE Earth Data Hub (ERA5-Land 9-variable Zarr, CMIP6 multi-model SSP projections, Copernicus GLO-90 DSM Horn slope & D8 drainage, and Sentinel-1 ARD coverage checks).',
    howToUse:
      'Use Stress Sim for hydrological scenarios, or select a sector module to inspect historical vs future SSP trends, DSM hillshades, native CMIP6 grid cells on the globe, and licence-aware exports.',
    outputs:
      'Projected portfolio risk scores alongside sector KPIs, ensemble spread tables, terrain profiles, and explicit missing-data / resolution guardrails.',
  },
  'data-integration': {
    title: 'Data Integration',
    summary:
      'Live connector control room showing only active, connected data feeds — DestinE Earth Data Hub, weather, satellite EO, hydrology, Cesium ion, NASA FIRMS, and 3D models.',
    connectsTo:
      'All live/on-demand backend connectors in /api/overview, /api/destine/capabilities, /api/destine/*, /api/firms/*, and /api/models.',
    howToUse:
      'Inspect collection entitlements and dataset-level STAC capabilities (including EDEN/HDA probe & Botswana coverage), view ERA5-Land Zarr charts, ingest NASA FIRMS fires, or launch heatmaps onto the globe.',
    outputs:
      'Transparent sync status, dataset-level variable/licence/resolution metadata, interactive DestinE climatology graphs, and dataset validation checks.',
  },
  'platform-audit': {
    title: 'Platform Audit',
    summary:
      'Automated integrity and honesty checks verifying database health, schema consistency, upstream connectivity, and layer-to-legend parity.',
    connectsTo:
      'Server-side /api/audit diagnostic suite covering SQLite storage, Open-Meteo ensemble reachability, and Cesium terrain disclosures.',
    howToUse:
      'Open this tab or re-run the audit after syncing data or changing configuration to confirm every subsystem passes.',
    outputs:
      'Pass/fail diagnostic checklist with timestamps and actionable details.',
  },
};

interface SectionInfoButtonProps {
  guideId: SectionGuideId;
  onStartTour?: () => void;
  align?: 'left' | 'right';
  placement?: 'bottom' | 'top';
  size?: 'sm' | 'md';
  label?: string;
}

export const SectionInfoButton: React.FC<SectionInfoButtonProps> = ({
  guideId,
  onStartTour,
  align = 'right',
  placement = 'bottom',
  size = 'sm',
  label,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const guide = SECTION_GUIDES[guideId];

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  if (!guide) return null;

  return (
    <div ref={wrapRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`About ${guide.title}`}
        aria-expanded={open}
        title={`Explain ${guide.title}`}
        className={`inline-flex items-center gap-1 rounded-lg border transition cursor-pointer ${
          open
            ? 'bg-[#D9A441]/20 border-[#D9A441]/70 text-[#D9A441]'
            : 'bg-slate-900/90 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
        } ${size === 'md' ? 'px-2.5 h-8 text-xs font-medium' : 'w-7 h-7 justify-center'}`}
      >
        <HelpCircle className="w-3.5 h-3.5 shrink-0" />
        {label && <span>{label}</span>}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            role="dialog"
            aria-label={`${guide.title} explanation`}
            onClick={(e) => e.stopPropagation()}
            className={`absolute w-80 max-w-[calc(100vw-32px)] z-[70] bg-[#040e1a]/98 backdrop-blur-md border border-[#1B7F79]/60 rounded-xl shadow-2xl p-3.5 text-xs text-slate-200 space-y-2.5 ${
              placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
            } ${align === 'left' ? 'left-0' : 'right-0'}`}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="min-w-0">
                <div className="font-display font-semibold text-white text-xs leading-snug">
                  {guide.title}
                </div>
                <p className="text-slate-300 mt-1 leading-relaxed">{guide.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close explanation"
                className="p-1 rounded-md text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2 leading-relaxed">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-teal-300">
                  Connects to
                </div>
                <div className="text-slate-300 mt-0.5">{guide.connectsTo}</div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                  How to use
                </div>
                <div className="text-slate-300 mt-0.5">{guide.howToUse}</div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-300">
                  Outputs
                </div>
                <div className="text-slate-300 mt-0.5">{guide.outputs}</div>
              </div>
            </div>

            {onStartTour && (
              <div className="pt-2 border-t border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onStartTour();
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#D9A441] text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:brightness-105"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>Full platform tour</span>
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
