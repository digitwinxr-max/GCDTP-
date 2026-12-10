import React from 'react';
import { BookOpen, ExternalLink, ShieldCheck, X } from 'lucide-react';

interface SourcesLicencesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const DATA_SOURCES = [
  {
    name: 'Open-Meteo Weather & Forecast API',
    license: 'CC BY 4.0 (Free tier is non-commercial)',
    scope: '14-day history + 8-day forecast (precip, Tmax, Tmin, ET0, wind, 0–7 cm soil moisture) across assets and polygons.',
    url: 'https://open-meteo.com/en/terms',
  },
  {
    name: 'ERA5 Reanalysis (1995–2024 Climatology Baseline)',
    license: 'Copernicus C3S / ECMWF Licence (via Open-Meteo Archive)',
    scope: '30-year day-of-year Tmax and 30-day rolling precipitation baselines cached per Botswana ADM1 district.',
    url: 'https://cds.climate.copernicus.eu/',
  },
  {
    name: 'Open-Meteo Ensemble API (40-Member Spread)',
    license: 'CC BY 4.0 (Free tier is non-commercial)',
    scope: 'P10 / P50 / P90 rainfall and Tmax uncertainty fan bands per asset.',
    url: 'https://open-meteo.com/en/docs/ensemble-api',
  },
  {
    name: 'GloFAS River Discharge (Copernicus EFAS/GloFAS)',
    license: 'CC BY 4.0 (via Open-Meteo Flood API)',
    scope: 'Daily modelled river discharge (m3/s) for catchments, ADM1 regions, and hydro assets.',
    url: 'https://www.globalfloods.eu/',
  },
  {
    name: 'HydroSHEDS (HydroBASINS L7 & HydroRIVERS)',
    license: 'WWF HydroSHEDS Free Non-Commercial / Academic & CC BY 4.0',
    scope: '150 Botswana/SADC HydroBASINS Level-7 catchments and 3,000 HydroRIVERS stream reaches (Strahler >= 2).',
    url: 'https://www.hydrosheds.org/',
  },
  {
    name: 'OpenStreetMap & Overpass / Nominatim',
    license: 'Open Database License (ODbL 1.0) · © OpenStreetMap contributors',
    scope: 'Bounded local roads, building centers, facilities, and verified asset footprints (Morupule B, Gaborone Dam, Orapa, Jwaneng, Okavango).',
    url: 'https://www.openstreetmap.org/copyright',
  },
  {
    name: 'geoBoundaries (Botswana ADM1 & ADM2)',
    license: 'CC BY 4.0 (RCMRD / SERVIR)',
    scope: '10 ADM1 districts and 25 ADM2 sub-district administrative boundaries.',
    url: 'https://www.geoboundaries.org/',
  },
  {
    name: 'Digital Earth Africa Water Observations from Space (WOfS)',
    license: 'CC BY 4.0',
    scope: 'Historical Gaborone Dam surface waterbody extent (ked7m5wwuf) and on-demand Landsat WOfS WMS tiles.',
    url: 'https://www.digitalearthafrica.org/',
  },
  {
    name: 'Microsoft Planetary Computer (Sentinel-2 L2A)',
    license: 'Copernicus Sentinel Data (Free & Open)',
    scope: 'On-demand Sentinel-2 L2A optical & NDVI imagery clipped to verified AOI polygons.',
    url: 'https://planetarycomputer.microsoft.com/',
  },
  {
    name: 'UCSB Climate Hazards Center (CHIRPS v3.0 Prelim)',
    license: 'CC BY 4.0',
    scope: '0.05-degree preliminary satellite rainfall clipped to Notwane upstream catchment.',
    url: 'https://www.chc.ucsb.edu/data/chirps',
  },
  {
    name: 'Basemaps & Spatial Indexing (Esri, CARTO, Uber H3)',
    license: 'Esri Terms / CARTO CC BY 3.0 / Apache 2.0 (H3)',
    scope: 'ArcGIS World Imagery, CARTO Dark/Light tiles, and discrete global H3 res-4/res-5 hexagonal grids.',
    url: 'https://h3geo.org/',
  },
];

export const SourcesLicencesModal: React.FC<SourcesLicencesModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        id="sources-licences-modal"
        className="w-full max-w-3xl max-h-[85dvh] bg-[#040e1a] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-200"
      >
        <div className="px-5 py-3.5 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-[#1B7F79] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-display font-semibold text-white truncate">
                Sources, Attribution &amp; Open Data Licences
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Every displayed metric traces to a stored database source, timestamp, and dataset licence.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sources & Licences"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-500/35 text-amber-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
            <div>
              <strong>Commercial Use Notice:</strong> Open-Meteo APIs (Forecast, Archive/ERA5, Ensemble, Flood) are provided under <strong>CC BY 4.0</strong> and their <strong>free tier is non-commercial</strong>. Commercial deployments require an Open-Meteo commercial API plan.
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {DATA_SOURCES.map((src) => (
              <div
                key={src.name}
                className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-white text-xs leading-snug">{src.name}</h3>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-teal-300 hover:text-white shrink-0"
                    title="Open source licence documentation"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="text-xs font-mono text-[#D9A441]">{src.license}</div>
                <p className="text-xs text-slate-300 leading-relaxed">{src.scope}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
